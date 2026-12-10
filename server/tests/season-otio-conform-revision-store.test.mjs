import test from "node:test";
import { createHash } from "node:crypto";
import { canonicalJson } from "../canonical-json.mjs";
import { verifySeasonOtioConformRevisionIntegrity, verifySeasonOtioConformRevisionHistory } from "../season-otio-conform-revision-store.mjs";

test("getLatestVerified returns the latest complete snapshot only after bounded full-history verification",async()=>{
 const statements=[];
 const snapshot={OTIO_SCHEMA:"Timeline.1",metadata:{name:"Latest"}};
 const row={id:"revision-1",project_id:"project",series_id:"series",season_id:"season",revision:1,
  parent_revision_id:null,approval_id:"approval-1",source_revision_token:"source-1",plan_fingerprint:"a".repeat(64),
  otio_snapshot:JSON.stringify(snapshot),checksum:createHash("sha256").update(canonicalJson(snapshot),"utf8").digest("hex"),
  applied_by:"actor",idempotency_key:"apply-1",created_at:"2026-12-10T00:00:00.000Z"};
 const client={async query(sql){statements.push(sql);
  if(sql.includes("AS revision_count"))return{rows:[{revision_count:"1",snapshot_bytes:"128"}]};
  if(sql.includes("SELECT * FROM executive_visuals_core.season_otio_conform_revisions"))return{rows:[row]};
  return{rows:[]};},release(){}};
 const store=createSeasonOtioConformRevisionStore({connect:async()=>client});
 const result=await store.getLatestVerified({actorId:"actor",projectId:"project",seriesId:"series",seasonId:"season"});
 assert.equal(result.integrity.valid,true);
 assert.equal(result.integrity.revisionCount,1);
 assert.equal(result.revision.id,"revision-1");
 assert.deepEqual(result.revision.otioSnapshot,snapshot);
 assert.equal(result.revision.checksum,row.checksum);
 const lockIndex=statements.findIndex(sql=>sql.includes("pg_advisory_xact_lock"));
 const sizeIndex=statements.findIndex(sql=>sql.includes("AS revision_count"));
 const readIndex=statements.findIndex(sql=>sql.includes("SELECT * FROM executive_visuals_core.season_otio_conform_revisions"));
 assert.ok(lockIndex>=0&&sizeIndex>lockIndex&&readIndex>sizeIndex);
 assert.equal(statements.at(-1),"COMMIT");
});

test("getLatestVerified fails closed before loading oversized recovery history",async()=>{
 const statements=[];
 const client={async query(sql){statements.push(sql);
  if(sql.includes("AS revision_count"))return{rows:[{revision_count:"5001",snapshot_bytes:"1024"}]};
  return{rows:[]};},release(){}};
 const store=createSeasonOtioConformRevisionStore({connect:async()=>client});
 await assert.rejects(store.getLatestVerified({actorId:"actor",projectId:"project",seriesId:"series",seasonId:"season"}),
  error=>error.code==="OTIO_REVISION_HISTORY_LIMIT_EXCEEDED");
 assert.equal(statements.some(sql=>sql.includes("SELECT * FROM executive_visuals_core.season_otio_conform_revisions")),false);
 assert.ok(statements.includes("ROLLBACK"));
});

test("history verification locks the append scope and bounds reads before loading snapshots",async()=>{
 const statements=[];
 const client={
  async query(sql){
   statements.push(sql);
   if(sql.includes("AS revision_count"))return{rows:[{revision_count:"5001",snapshot_bytes:"1024"}]};
   return{rows:[]};
  },
  release(){}
 };
 const store=createSeasonOtioConformRevisionStore({connect:async()=>client});
 await assert.rejects(store.verifyHistory({actorId:"actor",projectId:"project",seriesId:"series",seasonId:"season"}),
  error=>error.code==="OTIO_REVISION_HISTORY_LIMIT_EXCEEDED");
 const lockIndex=statements.findIndex(sql=>sql.includes("pg_advisory_xact_lock"));
 const sizeIndex=statements.findIndex(sql=>sql.includes("AS revision_count"));
 const snapshotReadIndex=statements.findIndex(sql=>sql.includes("otio_snapshot,checksum"));
 assert.ok(lockIndex>=0&&sizeIndex>lockIndex,"the append scope must be locked before measuring history");
 assert.equal(snapshotReadIndex,-1,"oversized history must be rejected before loading snapshot bodies");
});

test("history verification also rejects aggregate snapshot payloads above 64 MiB",async()=>{
 const client={
  async query(sql){
   if(sql.includes("AS revision_count"))return{rows:[{revision_count:"3",snapshot_bytes:String(64*1024*1024+1)}]};
   return{rows:[]};
  },
  release(){}
 };
 const store=createSeasonOtioConformRevisionStore({connect:async()=>client});
 await assert.rejects(store.verifyHistory({actorId:"actor",projectId:"project",seriesId:"series",seasonId:"season"}),
  error=>error.code==="OTIO_REVISION_HISTORY_LIMIT_EXCEEDED");
});

test("revision history verifies contiguous numbering, parent links, scope and checksums",()=>{
 const make=(id,revision,parent,series="series",season="season")=>{
  const snapshot={OTIO_SCHEMA:"Timeline.1",name:"Revision "+revision};
  return {id,revision,parent_revision_id:parent,project_id:"project",series_id:series,season_id:season,
   otio_snapshot:JSON.stringify(snapshot),checksum:createHash("sha256").update(canonicalJson(snapshot),"utf8").digest("hex")};
 };
 const first=make("r1",1,null),second=make("r2",2,"r1"),third=make("r3",3,"r2");
 assert.deepEqual(verifySeasonOtioConformRevisionHistory([first,second,third]),{
  valid:true,revisionCount:3,latestRevisionId:"r3",latestRevision:3
 });
 assert.deepEqual(verifySeasonOtioConformRevisionHistory([]),{
  valid:true,revisionCount:0,latestRevisionId:null,latestRevision:0
 });
});

test("revision history rejects gaps, broken parents, cross-scope rows and corrupt snapshots",()=>{
 const make=(id,revision,parent,series="series",season="season")=>{
  const snapshot={OTIO_SCHEMA:"Timeline.1",name:"Revision "+revision};
  return {id,revision,parent_revision_id:parent,project_id:"project",series_id:series,season_id:season,
   otio_snapshot:JSON.stringify(snapshot),checksum:createHash("sha256").update(canonicalJson(snapshot),"utf8").digest("hex")};
 };
 const first=make("r1",1,null),second=make("r2",2,"r1");
 assert.throws(()=>verifySeasonOtioConformRevisionHistory([first,{...second,revision:3}]),
  error=>error.code==="OTIO_REVISION_HISTORY_INTEGRITY_FAILURE");
 assert.throws(()=>verifySeasonOtioConformRevisionHistory([first,{...second,parent_revision_id:"other"}]),
  error=>error.code==="OTIO_REVISION_HISTORY_INTEGRITY_FAILURE");
 assert.throws(()=>verifySeasonOtioConformRevisionHistory([first,make("r2",2,"r1","other-series")]),
  error=>error.code==="OTIO_REVISION_HISTORY_INTEGRITY_FAILURE");
 assert.throws(()=>verifySeasonOtioConformRevisionHistory([first,{...second,checksum:"0".repeat(64)}]),
  error=>error.code==="OTIO_REVISION_INTEGRITY_FAILURE");
});

test("revision read integrity verifies the canonical snapshot checksum",()=>{
 const snapshot={OTIO_SCHEMA:"Timeline.1",metadata:{name:"Season",nested:{z:1,a:2}}};
 const serialized=canonicalJson(snapshot);
 const row={otio_snapshot:JSON.stringify(snapshot),checksum:createHash("sha256").update(serialized,"utf8").digest("hex")};
 assert.deepEqual(verifySeasonOtioConformRevisionIntegrity(row),snapshot);
});

test("revision read integrity rejects changed snapshots and malformed checksums",()=>{
 const snapshot={OTIO_SCHEMA:"Timeline.1",metadata:{name:"Season"}};
 const checksum=createHash("sha256").update(canonicalJson(snapshot),"utf8").digest("hex");
 assert.throws(()=>verifySeasonOtioConformRevisionIntegrity({otio_snapshot:JSON.stringify({...snapshot,metadata:{name:"Tampered"}}),checksum}),
  error=>error.code==="OTIO_REVISION_INTEGRITY_FAILURE");
 assert.throws(()=>verifySeasonOtioConformRevisionIntegrity({otio_snapshot:JSON.stringify(snapshot),checksum:"invalid"}),
  error=>error.code==="OTIO_REVISION_INTEGRITY_FAILURE");
 assert.throws(()=>verifySeasonOtioConformRevisionIntegrity({otio_snapshot:"{invalid",checksum}),
  error=>error.code==="OTIO_REVISION_INTEGRITY_FAILURE");
});

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { createCorePostgresProjectRepository, withCorePostgresActorTransaction } from "../core-postgres-project-repository.mjs";
import { createSeasonOtioConformApprovalStore } from "../season-otio-conform-approval-store.mjs";
import { createSeasonOtioConformRevisionStore } from "../season-otio-conform-revision-store.mjs";

const connectionString=process.env.CORE_POSTGRES_TEST_URL;
const makePlan=()=>({
 schemaVersion:1,kind:"executive_visuals.season_otio_conform_plan",sourceRevisionMatches:true,
 sourceRevisionVerified:true,actionCount:1,
 actions:[{id:"restore_missing_shot:shot-1",kind:"restore_missing_shot",shotId:"shot-1",requiresHumanDecision:false,automaticallyApplicable:false}],
 blockers:[],eligibleForApproval:true,approvalRequired:true,requiresHumanReview:true,executionMode:"preview_only",
 applied:false,mediaImported:false,providerSubmitted:false,creditsReserved:false,publicationApproved:false
});
const timeline=(approvalId,actorId,sourceRevisionToken)=>({
 OTIO_SCHEMA:"Timeline.1",name:"Season 1",tracks:{OTIO_SCHEMA:"Stack.1",name:"tracks",children:[{OTIO_SCHEMA:"Track.1",children:[]}]},
 metadata:{executive_visuals:{lastConform:{approvalId,approvedBy:actorId,approvedAt:"2026-12-06T00:00:00.000Z",sourceRevisionToken,
  actionIds:["restore_missing_shot:shot-1"],appliedInMemory:true,persisted:false}}}
});

test("revision store validates the OTIO envelope before acquiring a database connection",async()=>{
 const store=createSeasonOtioConformRevisionStore({connect(){throw new Error("must not connect");}});
 const invalid=[
  {},
  {OTIO_SCHEMA:"Timeline.1",tracks:{OTIO_SCHEMA:"Stack.1",children:"invalid"}},
  {OTIO_SCHEMA:"Timeline.1",tracks:{OTIO_SCHEMA:"Stack.1",children:[{OTIO_SCHEMA:"Clip.1",children:[]}]}},
  {OTIO_SCHEMA:"Timeline.1",tracks:{OTIO_SCHEMA:"Stack.1",children:[{OTIO_SCHEMA:"Track.1"}]}},
  {OTIO_SCHEMA:"Timeline.1",tracks:{OTIO_SCHEMA:"Stack.1",children:[{OTIO_SCHEMA:"Track.1",children:[null]}]}},
  {OTIO_SCHEMA:"Timeline.1",tracks:{OTIO_SCHEMA:"Stack.1",children:[{OTIO_SCHEMA:"Track.1",children:["Clip.1"]}]}},
  {OTIO_SCHEMA:"Timeline.1",tracks:{OTIO_SCHEMA:"Stack.1",children:[{OTIO_SCHEMA:"Track.1",children:[{}]}]}},
 ];
 for(const value of invalid){
  await assert.rejects(store.persistApprovedConform({actorId:"actor",projectId:"project",approvalId:"approval",sourceRevisionToken:"source",
   planFingerprint:"a".repeat(64),timeline:value,expectedParentRevisionId:null,idempotencyKey:"key"}),TypeError);
 }
});

test("revision store requires a real OTIO snapshot and a 64-character plan fingerprint",async()=>{
 const store=createSeasonOtioConformRevisionStore({connect(){throw new Error("must not connect");}});
 await assert.rejects(store.persistApprovedConform({actorId:"actor",projectId:"project",approvalId:"approval",sourceRevisionToken:"source",
  planFingerprint:"not-a-hash",timeline:timeline("approval","actor","source"),idempotencyKey:"key"}),/SHA-256/);
});

test("PostgreSQL conform persistence atomically consumes approval and appends immutable revision history",{skip:!connectionString},async()=>{
 const pool=new Pool({connectionString,max:1,ssl:false});
 const repository=createCorePostgresProjectRepository(pool);
 const approvals=createSeasonOtioConformApprovalStore(pool);
 const revisions=createSeasonOtioConformRevisionStore(pool);
 const suffix=randomUUID(),owner="otio-revision-owner-"+suffix,project="otio-revision-project-"+suffix;
 try{
  await repository.ensureActorIdentity(owner,{email:owner+"@example.invalid",authSource:"supabase"});
  await repository.createProject(owner,{id:project,name:"OTIO revision persistence",description:"Disposable integration fixture",settings:{}});
  const sourceRevisionToken="season-source-"+suffix,plan=makePlan();
  const approved=await approvals.create({actorId:owner,projectId:project,seriesId:"series-1",seasonId:"season-1",sourceRevisionToken,plan,idempotencyKey:"approval-"+suffix});
  const snapshot=timeline(approved.approval.id,owner,sourceRevisionToken);
  const fingerprint=approved.approval.planFingerprint;
  const first=await revisions.persistApprovedConform({actorId:owner,projectId:project,approvalId:approved.approval.id,sourceRevisionToken,planFingerprint:fingerprint,
   timeline:snapshot,expectedParentRevisionId:null,idempotencyKey:"apply-"+suffix});
  assert.equal(first.duplicate,false);
  assert.equal(first.revision.revision,1);
  assert.equal(first.revision.parentRevisionId,null);
  assert.equal(first.revision.otioSnapshot.metadata.executive_visuals.lastConform.persisted,true);
  assert.match(first.revision.checksum,/^[a-f0-9]{64}$/);
  const readBack=await revisions.get({actorId:owner,projectId:project,revisionId:first.revision.id});
  assert.equal(readBack.checksum,first.revision.checksum);
  assert.deepEqual(readBack.otioSnapshot,first.revision.otioSnapshot);
  assert.deepEqual(await revisions.verifyHistory({actorId:owner,projectId:project,seriesId:"series-1",seasonId:"season-1"}),{
   valid:true,revisionCount:1,latestRevisionId:first.revision.id,latestRevision:1
  });
  assert.equal((await approvals.get({actorId:owner,projectId:project,approvalId:approved.approval.id})).status,"consumed");
  const replay=await revisions.persistApprovedConform({actorId:owner,projectId:project,approvalId:approved.approval.id,sourceRevisionToken,planFingerprint:fingerprint,
   timeline:snapshot,expectedParentRevisionId:null,idempotencyKey:"apply-"+suffix});
  assert.equal(replay.duplicate,true);
  assert.equal(replay.revision.id,first.revision.id);
  await assert.rejects(revisions.persistApprovedConform({actorId:owner,projectId:project,approvalId:approved.approval.id,sourceRevisionToken,planFingerprint:fingerprint,
   timeline:snapshot,expectedParentRevisionId:null,idempotencyKey:"apply-alternate-"+suffix}),error=>error.code==="OTIO_REVISION_IDEMPOTENCY_CONFLICT",
   "replaying one approval with a different idempotency key must conflict rather than silently alias a different request");
  assert.equal((await revisions.list({actorId:owner,projectId:project,seriesId:"series-1",seasonId:"season-1"})).length,1);
  let mutationError=null,mutationRows=0;
  try{
   const mutation=await pool.query("UPDATE executive_visuals_core.season_otio_conform_revisions SET checksum=$1 WHERE id=$2 RETURNING id",["0".repeat(64),first.revision.id]);
   mutationRows=mutation.rowCount;
  }catch(error){mutationError=error;}
  assert.ok(mutationRows===0||/immutable/i.test(String(mutationError?.message||"")),
   "revision mutation must be blocked by RLS or the immutable database trigger");
  await assert.rejects(revisions.persistApprovedConform({actorId:owner,projectId:project,approvalId:approved.approval.id,sourceRevisionToken,planFingerprint:fingerprint,
   timeline:{...snapshot,name:"tampered"},expectedParentRevisionId:null,idempotencyKey:"apply-different-"+suffix}),error=>error.code==="OTIO_REVISION_IDEMPOTENCY_CONFLICT");
  const audit=await withCorePostgresActorTransaction(pool,owner,client=>client.query("SELECT event_type FROM executive_visuals_core.audit_events WHERE project_id=$1 AND subject_type='season_otio_conform_revision'",[project]));
  assert.equal(audit.rows.length,1);
 }finally{await pool.end();}
});

test("PostgreSQL conform persistence rejects stale parent revisions and unauthorized approvers",{skip:!connectionString},async()=>{
 const pool=new Pool({connectionString,max:1,ssl:false});
 const repository=createCorePostgresProjectRepository(pool),approvals=createSeasonOtioConformApprovalStore(pool),revisions=createSeasonOtioConformRevisionStore(pool);
 const suffix=randomUUID(),owner="otio-revision-owner-"+suffix,reviewer="otio-revision-reviewer-"+suffix,project="otio-revision-project-"+suffix;
 try{
  await repository.ensureActorIdentity(owner,{email:owner+"@example.invalid",authSource:"supabase"});
  await repository.ensureActorIdentity(reviewer,{email:reviewer+"@example.invalid",authSource:"supabase"});
  await repository.createProject(owner,{id:project,name:"OTIO stale parent",description:"Disposable integration fixture",settings:{}});
  await repository.addProjectMember(owner,project,reviewer,"reviewer");
  const sourceRevisionToken="source-"+suffix,plan=makePlan();
  const approved=await approvals.create({actorId:owner,projectId:project,seriesId:"series",seasonId:"season",sourceRevisionToken,plan,idempotencyKey:"approval-"+suffix});
  const snapshot=timeline(approved.approval.id,owner,sourceRevisionToken);
  const args={projectId:project,approvalId:approved.approval.id,sourceRevisionToken,planFingerprint:approved.approval.planFingerprint,timeline:snapshot,expectedParentRevisionId:null,idempotencyKey:"apply-"+suffix};
  await assert.rejects(revisions.persistApprovedConform({actorId:reviewer,...args}),error=>error.code==="OTIO_APPROVAL_NOT_FOUND");
  const first=await revisions.persistApprovedConform({actorId:owner,...args});
  const nextApproval=await approvals.create({actorId:owner,projectId:project,seriesId:"series",seasonId:"season",sourceRevisionToken:"source-next-"+suffix,plan,idempotencyKey:"approval-next-"+suffix});
  const nextSnapshot=timeline(nextApproval.approval.id,owner,"source-next-"+suffix);
  await assert.rejects(revisions.persistApprovedConform({actorId:owner,projectId:project,approvalId:nextApproval.approval.id,sourceRevisionToken:"source-next-"+suffix,
   planFingerprint:nextApproval.approval.planFingerprint,timeline:nextSnapshot,expectedParentRevisionId:null,idempotencyKey:"apply-next-"+suffix}),
   error=>error.code==="OTIO_REVISION_PARENT_CONFLICT"&&error.currentRevisionId===first.revision.id);
 }finally{await pool.end();}
});
