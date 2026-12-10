import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { createCorePostgresProjectRepository, withCorePostgresActorTransaction } from "../core-postgres-project-repository.mjs";
import { createSeasonOtioConformApprovalStore } from "../season-otio-conform-approval-store.mjs";

const connectionString=process.env.CORE_POSTGRES_TEST_URL;
const reverseKeysDeep=value=>Array.isArray(value)?value.map(reverseKeysDeep):
 value&&typeof value==="object"?Object.fromEntries(Object.entries(value).reverse().map(([key,item])=>[key,reverseKeysDeep(item)])):value;
const plan=()=>({
 schemaVersion:1,kind:"executive_visuals.season_otio_conform_plan",sourceRevisionMatches:true,
 sourceRevisionVerified:true,actionCount:1,
 actions:[{id:"restore_missing_shot:shot-1",kind:"restore_missing_shot",shotId:"shot-1",requiresHumanDecision:false,automaticallyApplicable:false}],
 blockers:[],eligibleForApproval:true,approvalRequired:true,requiresHumanReview:true,executionMode:"preview_only",
 applied:false,mediaImported:false,providerSubmitted:false,creditsReserved:false,publicationApproved:false
});

test("PostgreSQL OTIO approval ledger enforces project RLS, idempotency and revocation",{skip:!connectionString},async()=>{
 const pool=new Pool({connectionString,max:1,ssl:false});
 const repository=createCorePostgresProjectRepository(pool);
 const store=createSeasonOtioConformApprovalStore(pool);
 const suffix=randomUUID();
 const ownerId="otio-owner-"+suffix,editorId="otio-editor-"+suffix,reviewerId="otio-reviewer-"+suffix;
 const projectId="otio-project-"+suffix;
 try{
  for(const [id,email] of [[ownerId,ownerId+"@example.invalid"],[editorId,editorId+"@example.invalid"],[reviewerId,reviewerId+"@example.invalid"]]){
   await repository.ensureActorIdentity(id,{email,authSource:"supabase"});
  }
  await repository.createProject(ownerId,{id:projectId,name:"OTIO approval integration",description:"Disposable tenant fixture",settings:{}});
  await repository.addProjectMember(ownerId,projectId,editorId,"editor");
  await repository.addProjectMember(ownerId,projectId,reviewerId,"reviewer");

  const input={projectId,seriesId:"series-1",seasonId:"season-1",sourceRevisionToken:"source-revision-1",plan:plan(),idempotencyKey:"owner-approval-1"};
  const created=await store.create({actorId:ownerId,...input});
  assert.equal(created.duplicate,false);
  assert.equal(created.approval.status,"approved");
  assert.equal(created.approval.projectId,projectId);
  assert.equal(created.approval.approvedBy,ownerId);
  assert.equal(created.approval.approvedActionIds.length,1);
  assert.match(created.approval.planFingerprint,/^[a-f0-9]{64}$/);

  const duplicate=await store.create({actorId:ownerId,...input});
  assert.equal(duplicate.duplicate,true);
  assert.equal(duplicate.approval.id,created.approval.id);

  const reordered=await store.create({actorId:ownerId,...input,plan:reverseKeysDeep(plan())});
  assert.equal(reordered.duplicate,true,"JSON object key order must not change the canonical plan fingerprint");
  assert.equal(reordered.approval.id,created.approval.id);
  await assert.rejects(
   store.create({actorId:ownerId,...input,seriesId:"different-series"}),
   error=>error.code==="OTIO_APPROVAL_IDEMPOTENCY_CONFLICT",
   "an idempotency key cannot be rebound to another series even when the plan bytes match"
  );
  await assert.rejects(
   store.create({actorId:ownerId,...input,seasonId:"different-season"}),
   error=>error.code==="OTIO_APPROVAL_IDEMPOTENCY_CONFLICT",
   "an idempotency key cannot be rebound to another season even when the plan bytes match"
  );
  await assert.rejects(
   store.create({actorId:ownerId,...input,plan:{...plan(),actions:[{id:"restore_missing_shot:other",kind:"restore_missing_shot"}]}}),
   error=>error.code==="OTIO_APPROVAL_IDEMPOTENCY_CONFLICT"
  );

  const editorApproval=await store.create({actorId:editorId,...input,idempotencyKey:"editor-approval-1"});
  assert.equal(editorApproval.approval.approvedBy,editorId);
  assert.equal((await store.get({actorId:editorId,projectId,approvalId:editorApproval.approval.id})).id,editorApproval.approval.id);
  assert.equal((await store.list({actorId:ownerId,projectId,seasonId:"season-1"})).length,2);
  assert.equal(await store.get({actorId:reviewerId,projectId:"missing-project",approvalId:created.approval.id}),null);

  await assert.rejects(
   store.create({actorId:reviewerId,...input,idempotencyKey:"reviewer-cannot-approve"}),
   error=>error.code==="42501"
  );

  const editorApproval2=await store.create({actorId:editorId,...input,idempotencyKey:"editor-approval-2"});
  const revoked=await store.revoke({actorId:ownerId,projectId,approvalId:editorApproval2.approval.id});
  assert.equal(revoked.status,"revoked");
  assert.ok(revoked.revokedAt);
  assert.equal(await store.revoke({actorId:ownerId,projectId,approvalId:editorApproval2.approval.id}),null);

  const audit=await withCorePostgresActorTransaction(pool,ownerId,client=>client.query(
   "SELECT event_type FROM executive_visuals_core.audit_events WHERE project_id=$1 AND subject_type='season_otio_conform_approval' ORDER BY id",
   [projectId]
  ));
  assert.deepEqual(audit.rows.map(row=>row.event_type),[
   "season.otio.conform.approved","season.otio.conform.approved",
   "season.otio.conform.approved","season.otio.conform.revoked"
  ]);
 }finally{await pool.end();}
});

test("PostgreSQL OTIO approval store rejects blocked, duplicate and manual-review plans",async()=>{
 const pool={connect(){}};
 const store=createSeasonOtioConformApprovalStore(pool);
 const invalid=[
  {...plan(),eligibleForApproval:false,blockers:["stale source"]},
  {...plan(),actions:[{id:"x",kind:"review_unknown_clip"}]},
  {...plan(),actions:[{id:"x",kind:"restore_missing_shot"},{id:"x",kind:"restore_missing_shot"}],actionCount:2}
 ];
 for(const candidate of invalid){
  await assert.rejects(store.create({actorId:"actor",projectId:"project",seriesId:"series",seasonId:"season",sourceRevisionToken:"revision",plan:candidate,idempotencyKey:"key"}),/Only a current|Conform action IDs|manual-reconstruction/);
 }
});

test("approval store does not expose a standalone consume transition",()=>{
 const store=createSeasonOtioConformApprovalStore({connect(){throw new Error("must not connect");}});
 assert.equal(store.consume,undefined);
});
