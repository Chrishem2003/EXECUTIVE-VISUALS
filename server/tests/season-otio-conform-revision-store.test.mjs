import test from "node:test";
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

test("PostgreSQL conform apply serializes competing approvals against the same parent revision",{skip:!connectionString},async()=>{
 const pool=new Pool({connectionString,max:4,ssl:false});
 const repository=createCorePostgresProjectRepository(pool);
 const approvals=createSeasonOtioConformApprovalStore(pool);
 const revisions=createSeasonOtioConformRevisionStore(pool);
 const suffix=randomUUID(),owner="otio-race-owner-"+suffix,project="otio-race-project-"+suffix;
 try{
  await repository.ensureActorIdentity(owner,{email:owner+"@example.invalid",authSource:"supabase"});
  await repository.createProject(owner,{id:project,name:"OTIO concurrent apply",description:"Disposable concurrency fixture",settings:{}});
  const sourceRevisionToken="shared-source-"+suffix,plan=makePlan();
  const [left,right]=await Promise.all([
   approvals.create({actorId:owner,projectId:project,seriesId:"series-race",seasonId:"season-race",sourceRevisionToken,plan,idempotencyKey:"approval-left-"+suffix}),
   approvals.create({actorId:owner,projectId:project,seriesId:"series-race",seasonId:"season-race",sourceRevisionToken,plan,idempotencyKey:"approval-right-"+suffix})
  ]);
  const apply=(approval,idempotencyKey)=>revisions.persistApprovedConform({
   actorId:owner,projectId:project,approvalId:approval.id,sourceRevisionToken,
   planFingerprint:approval.planFingerprint,timeline:timeline(approval.id,owner,sourceRevisionToken),
   expectedParentRevisionId:null,idempotencyKey:idempotencyKey+"-"+suffix
  });
  const outcomes=await Promise.allSettled([
   apply(left.approval,"apply-left"),
   apply(right.approval,"apply-right")
  ]);
  const fulfilled=outcomes.filter(x=>x.status==="fulfilled");
  const rejected=outcomes.filter(x=>x.status==="rejected");
  assert.equal(fulfilled.length,1,"exactly one competing conform may append from the empty parent");
  assert.equal(rejected.length,1,"the stale competing conform must conflict");
  assert.equal(rejected[0].reason?.code,"OTIO_REVISION_PARENT_CONFLICT");
  const history=await revisions.list({actorId:owner,projectId:project,seriesId:"series-race",seasonId:"season-race"});
  assert.equal(history.length,1,"a competing apply must never create a fork");
  assert.equal(history[0].revision,1);
  const statuses=await Promise.all([
   approvals.get({actorId:owner,projectId:project,approvalId:left.approval.id}),
   approvals.get({actorId:owner,projectId:project,approvalId:right.approval.id})
  ]);
  assert.deepEqual(statuses.map(x=>x.status).sort(),["approved","consumed"],
   "the losing approval must remain available and must not be consumed");
 }finally{await pool.end();}
});

test("PostgreSQL conform apply treats concurrent duplicate delivery as one idempotent revision",{skip:!connectionString},async()=>{
 const pool=new Pool({connectionString,max:4,ssl:false});
 const repository=createCorePostgresProjectRepository(pool);
 const approvals=createSeasonOtioConformApprovalStore(pool);
 const revisions=createSeasonOtioConformRevisionStore(pool);
 const suffix=randomUUID(),owner="otio-replay-race-owner-"+suffix,project="otio-replay-race-project-"+suffix;
 try{
  await repository.ensureActorIdentity(owner,{email:owner+"@example.invalid",authSource:"supabase"});
  await repository.createProject(owner,{id:project,name:"OTIO duplicate delivery",description:"Disposable concurrency fixture",settings:{}});
  const sourceRevisionToken="replay-source-"+suffix,plan=makePlan();
  const approved=await approvals.create({actorId:owner,projectId:project,seriesId:"series-replay",seasonId:"season-replay",sourceRevisionToken,plan,idempotencyKey:"approval-replay-"+suffix});
  const args={actorId:owner,projectId:project,approvalId:approved.approval.id,sourceRevisionToken,
   planFingerprint:approved.approval.planFingerprint,timeline:timeline(approved.approval.id,owner,sourceRevisionToken),
   expectedParentRevisionId:null,idempotencyKey:"apply-replay-"+suffix};
  const outcomes=await Promise.all([
   revisions.persistApprovedConform(args),
   revisions.persistApprovedConform(args)
  ]);
  assert.equal(outcomes.filter(x=>x.duplicate===false).length,1,"one delivery creates the revision");
  assert.equal(outcomes.filter(x=>x.duplicate===true).length,1,"the concurrent retry resolves to the same revision");
  assert.equal(outcomes[0].revision.id,outcomes[1].revision.id);
  assert.equal(outcomes[0].revision.checksum,outcomes[1].revision.checksum);
  const history=await revisions.list({actorId:owner,projectId:project,seriesId:"series-replay",seasonId:"season-replay"});
  assert.equal(history.length,1,"duplicate delivery must not append a second revision");
  assert.equal((await approvals.get({actorId:owner,projectId:project,approvalId:approved.approval.id})).status,"consumed");
 }finally{await pool.end();}
});

