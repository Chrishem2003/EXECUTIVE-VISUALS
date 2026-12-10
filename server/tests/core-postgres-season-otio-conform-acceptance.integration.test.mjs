import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { Pool } from "pg";
import { buildSeriesProductionPlan } from "../../src/core/series-production.ts";
import { buildSeasonEditAssembly } from "../../src/core/season-edit-assembly.ts";
import { buildSeasonOpenTimelineIO } from "../../src/core/season-open-timeline-io.ts";
import { reconcileSeasonOpenTimelineIO } from "../../src/core/season-open-timeline-reconciliation.ts";
import { buildSeasonOtioConformPlan } from "../../src/core/season-otio-conform-plan.ts";
import { createCorePostgresProjectRepository, withCorePostgresActorTransaction } from "../core-postgres-project-repository.mjs";
import { createSeasonOtioConformApprovalStore } from "../season-otio-conform-approval-store.mjs";
import { createSeasonOtioConformRevisionStore } from "../season-otio-conform-revision-store.mjs";
import { createSeasonOtioConformExecutionService } from "../season-otio-conform-execution-service.mjs";
import { createCorePostgresSeasonOtioDependencies } from "../core-postgres-season-otio-dependencies.mjs";

const connectionString=process.env.CORE_POSTGRES_TEST_URL;
const stableJson=value=>Array.isArray(value)?"["+value.map(stableJson).join(",")+"]":
  value&&typeof value==="object"?"{"+Object.keys(value).sort().map(key=>JSON.stringify(key)+":"+stableJson(value[key])).join(",")+"}":JSON.stringify(value);

test("PostgreSQL conform acceptance: role boundaries, concurrent apply, stale parent, immutable snapshot and tenant isolation",
 {skip:!connectionString},async()=>{
 const adminConnectionString=process.env.CORE_POSTGRES_ADMIN_URL||connectionString;
 const adminPool=new Pool({connectionString:adminConnectionString,max:4,ssl:false});
 const suffix=randomUUID();
 const testRole="ev_otio_test_"+suffix.replace(/-/g,"");
 const testPassword=randomUUID()+randomUUID();
 let pool=null;
 await adminPool.query(
  "CREATE ROLE "+testRole+" LOGIN PASSWORD '"+testPassword+"' NOSUPERUSER NOBYPASSRLS"
 );
 try{
  await adminPool.query("GRANT USAGE ON SCHEMA executive_visuals_core TO "+testRole);
  await adminPool.query("GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA executive_visuals_core TO "+testRole);
  await adminPool.query("GRANT SELECT,INSERT ON executive_visuals_core.season_otio_conform_revisions TO "+testRole);
  await adminPool.query("GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA executive_visuals_core TO "+testRole);
  await adminPool.query("GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA executive_visuals_core TO "+testRole);
  const appUrl=new URL(connectionString);
  appUrl.username=testRole;
  appUrl.password=testPassword;
  pool=new Pool({connectionString:appUrl.toString(),max:8,ssl:false});
 }catch(error){
  await adminPool.query("DROP OWNED BY "+testRole).catch(()=>{});
  await adminPool.query("DROP ROLE IF EXISTS "+testRole).catch(()=>{});
  await adminPool.end();
  throw error;
 }
 const repository=createCorePostgresProjectRepository(pool);
 const approvalStore=createSeasonOtioConformApprovalStore(pool);
 const revisionStore=createSeasonOtioConformRevisionStore(pool);
 const ownerId="batch381-owner-"+suffix,editorId="batch381-editor-"+suffix;
 const reviewerId="batch381-reviewer-"+suffix,viewerId="batch381-viewer-"+suffix;
 const strangerId="batch381-stranger-"+suffix,projectId="batch381-project-"+suffix;
 try{
  for(const actorId of [ownerId,editorId,reviewerId,viewerId,strangerId]){
   await repository.ensureActorIdentity(actorId,{email:actorId+"@example.invalid",authSource:"supabase"});
  }
  await repository.createProject(ownerId,{id:projectId,name:"Batch 381 OTIO acceptance",description:"Disposable integration fixture",settings:{}});
  await repository.addProjectMember(ownerId,projectId,editorId,"editor");
  await repository.addProjectMember(ownerId,projectId,reviewerId,"reviewer");
  await repository.addProjectMember(ownerId,projectId,viewerId,"viewer");

  assert.equal(await repository.getProjectAccessRole(ownerId,projectId),"owner");
  assert.equal(await repository.getProjectAccessRole(editorId,projectId),"editor");
  assert.equal(await repository.getProjectAccessRole(reviewerId,projectId),"reviewer");
  assert.equal(await repository.getProjectAccessRole(viewerId,projectId),"viewer");
  assert.equal(await repository.getProjectAccessRole(strangerId,projectId),null);

  const series=buildSeriesProductionPlan({
   title:"Northstar Stories",premise:"A short-form documentary series about independent makers.",
   format:"documentary",genre:"Documentary",seasonCount:1,episodesPerSeason:3,
   episodeRuntimeSeconds:60,shotLengthSeconds:10,aspectRatio:"16:9",frameRate:24,
   resolution:"1080p",visualStyle:"Natural cinematic documentary",language:"English",
   voiceMode:"Narration",captions:"English captions",music:"Restrained documentary score",
   cameraLanguage:"Observational handheld",shotComposition:"Naturalistic compositions",
   pacing:"Measured",colorGrade:"Warm neutral"
  });
  const seriesId=series.id,seasonId=series.seasons[0].id;
  await repository.saveWorkspaceDocument(ownerId,projectId,{seriesProductionPlans:{[seriesId]:series}},0);
  const assembly=buildSeasonEditAssembly(series,seasonId,projectId,()=>new Date("2026-12-07T00:00:00.000Z"));
  const timeline=buildSeasonOpenTimelineIO(assembly);
  const picture=timeline.tracks.children.find(track=>track.metadata?.executive_visuals?.lane==="picture");
  assert.ok(picture&&picture.children.length>2);
  picture.children.splice(2,1);
  const plan=buildSeasonOtioConformPlan(reconcileSeasonOpenTimelineIO(assembly,timeline));
  assert.equal(plan.eligibleForApproval,true);
  assert.equal(plan.blockers.length,0);

  const dependencies=createCorePostgresSeasonOtioDependencies({repository});
  assert.equal(await dependencies.authorizeProject({actorId:ownerId,projectId}),true);
  assert.equal(await dependencies.authorizeProject({actorId:editorId,projectId}),true);
  assert.equal(await dependencies.authorizeProject({actorId:reviewerId,projectId}),false);
  assert.equal(await dependencies.authorizeProject({actorId:viewerId,projectId}),false);
  assert.equal(await dependencies.authorizeProject({actorId:strangerId,projectId}),false);

  const service=createSeasonOtioConformExecutionService({
   approvalStore,revisionStore,...dependencies,now:()=>new Date("2026-12-07T00:15:00.000Z")
  });
  const editorApproval=await approvalStore.create({
   actorId:editorId,projectId,seriesId,seasonId,sourceRevisionToken:assembly.sourceRevisionToken,
   plan,idempotencyKey:"batch381-editor-approval-"+suffix
  });
  const applyInput={actorId:editorId,projectId,seriesId,seasonId,approvalId:editorApproval.approval.id,
   importedTimeline:timeline,expectedParentRevisionId:null,idempotencyKey:"batch381-concurrent-apply-"+suffix};

  const before=JSON.stringify(timeline);
  const concurrent=await Promise.all([service.apply(applyInput),service.apply(applyInput)]);
  assert.equal(concurrent.filter(result=>result.duplicate===false).length,1,"exactly one concurrent request must create the revision");
  assert.equal(concurrent.filter(result=>result.duplicate===true).length,1,"the competing request must resolve as an idempotent replay");
  assert.equal(JSON.stringify(timeline),before,"the imported OTIO object must remain detached and unmodified");
  assert.ok(concurrent.every(result=>result.persisted===true&&result.providerSubmitted===false&&result.creditsReserved===false));

  const revisions=await revisionStore.list({actorId:editorId,projectId,seriesId,seasonId});
  assert.equal(revisions.length,1);
  assert.equal("otioSnapshot" in revisions[0],false,"revision history listing must not transfer full OTIO snapshots");
  const saved=await revisionStore.get({actorId:editorId,projectId,revisionId:revisions[0].id});
  assert.equal(saved.revision,1);
  assert.equal(saved.parentRevisionId,null);
  assert.equal(saved.approvalId,editorApproval.approval.id);
  assert.equal(saved.otioSnapshot.metadata.executive_visuals.lastConform.persisted,true);
  const latestVerified=await revisionStore.getLatestVerified({actorId:editorId,projectId,seriesId,seasonId});
  assert.equal(latestVerified.integrity.valid,true,"the latest review snapshot must be backed by a complete verified history");
  assert.equal(latestVerified.integrity.revisionCount,1);
  assert.equal(latestVerified.integrity.latestRevisionId,saved.id);
  assert.equal(latestVerified.revision.id,saved.id);
  assert.deepEqual(latestVerified.revision.otioSnapshot,saved.otioSnapshot);
  const checksum=createHash("sha256").update(stableJson(saved.otioSnapshot),"utf8").digest("hex");
  assert.equal(saved.checksum,checksum,"the reloaded OTIO snapshot must reproduce its stored checksum");

  const ownerApproval=await approvalStore.create({
   actorId:ownerId,projectId,seriesId,seasonId,sourceRevisionToken:assembly.sourceRevisionToken,
   plan,idempotencyKey:"batch381-owner-approval-"+suffix
  });
  await assert.rejects(
   withCorePostgresActorTransaction(pool,ownerId,client=>client.query(
    "UPDATE executive_visuals_core.season_otio_conform_approvals SET status='consumed',consumed_at=$3 WHERE project_id=$1 AND id=$2 RETURNING id",
    [projectId,ownerApproval.approval.id,new Date("2026-12-07T00:20:00.000Z").toISOString()]
   )),
   error=>error.code==="23514"&&String(error.message).includes("SEASON_OTIO_APPROVAL_REQUIRES_PERSISTED_REVISION")
  );
  assert.equal((await approvalStore.get({actorId:ownerId,projectId,approvalId:ownerApproval.approval.id})).status,"approved",
   "a direct consume attempt without a revision must leave the approval available");
  await assert.rejects(()=>service.apply({
   actorId:ownerId,projectId,seriesId,seasonId,approvalId:ownerApproval.approval.id,
   importedTimeline:timeline,expectedParentRevisionId:null,idempotencyKey:"batch381-stale-parent-"+suffix
  }),error=>error.code==="OTIO_REVISION_PARENT_CONFLICT");

  const rollbackSuffix=suffix.replace(/-/g,"");
  const rollbackFunction="test_otio_audit_failure_"+rollbackSuffix;
  const rollbackTrigger="test_otio_audit_failure_trigger_"+rollbackSuffix;
  await adminPool.query(
   "CREATE FUNCTION public."+rollbackFunction+"() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN " +
   "IF NEW.event_type = ''season.otio.conform.persisted'' THEN " +
   "RAISE EXCEPTION ''TEST_OTIO_AUDIT_FAILURE''; END IF; RETURN NEW; END;'"
  );
  await adminPool.query(`CREATE TRIGGER ${rollbackTrigger}
    BEFORE INSERT ON executive_visuals_core.audit_events
    FOR EACH ROW EXECUTE FUNCTION public.${rollbackFunction}()`);
  try{
   await assert.rejects(()=>service.apply({
    actorId:ownerId,projectId,seriesId,seasonId,approvalId:ownerApproval.approval.id,
    importedTimeline:timeline,expectedParentRevisionId:saved.id,idempotencyKey:"batch381-rollback-"+suffix
   }),error=>String(error.message).includes("TEST_OTIO_AUDIT_FAILURE"));
   assert.equal((await approvalStore.get({actorId:ownerId,projectId,approvalId:ownerApproval.approval.id})).status,"approved",
    "an audit failure must roll back approval consumption");
   assert.equal((await revisionStore.list({actorId:ownerId,projectId,seriesId,seasonId})).length,1,
    "an audit failure must roll back the new conform revision");
  }finally{
   await adminPool.query(`DROP TRIGGER IF EXISTS ${rollbackTrigger} ON executive_visuals_core.audit_events`);
   await adminPool.query(`DROP FUNCTION IF EXISTS public.${rollbackFunction}()`);
  }

  for(const actorId of [reviewerId,viewerId,strangerId]){
   await assert.rejects(()=>service.apply({
    actorId,projectId,seriesId,seasonId,approvalId:ownerApproval.approval.id,
    importedTimeline:timeline,expectedParentRevisionId:saved.id,idempotencyKey:"batch381-denied-"+actorId
   }),error=>error.code==="OTIO_PROJECT_FORBIDDEN");
  }
  assert.equal(await revisionStore.get({actorId:strangerId,projectId,revisionId:saved.id}),null,
   "a different tenant must not read the conform snapshot");

  const immutableTrigger=await adminPool.query(
   `SELECT pg_get_functiondef(t.tgfoid) AS function_definition
    FROM pg_trigger t
    WHERE t.tgrelid='executive_visuals_core.season_otio_conform_revisions'::regclass
      AND t.tgname='season_otio_revision_immutable' AND NOT t.tgisinternal`
  );
  assert.equal(immutableTrigger.rowCount,1,"the append-only database trigger must be installed");
  assert.match(immutableTrigger.rows[0].function_definition,/RAISE EXCEPTION/,
   "the append-only trigger must reject mutation even for privileged database roles");
  let mutationRejected=false;
  try{
   const attemptedMutation=await pool.query(
    "UPDATE executive_visuals_core.season_otio_conform_revisions SET checksum=$2 WHERE id=$1",
    [saved.id,"f".repeat(64)]
   );
   mutationRejected=attemptedMutation.rowCount===0;
  }catch(error){
   mutationRejected=error?.code==="42501"||error?.code==="55000";
  }
  assert.equal(mutationRejected,true,
   "the application database role must not be able to update immutable revision rows");
  let privilegedMutationRejected=false;
  try{
   await adminPool.query(
    "UPDATE executive_visuals_core.season_otio_conform_revisions SET checksum=$2 WHERE id=$1",
    [saved.id,"e".repeat(64)]
   );
  }catch(error){
   privilegedMutationRejected=error?.code==="55000";
  }
  assert.equal(privilegedMutationRejected,true,
   "the database immutability trigger must reject mutation even for a privileged role");
  const reloaded=await revisionStore.get({actorId:editorId,projectId,revisionId:saved.id});
  assert.equal(reloaded.checksum,saved.checksum);
  assert.deepEqual(reloaded.otioSnapshot,saved.otioSnapshot);
 }finally{
  if(pool)await pool.end();
  await adminPool.query("DROP OWNED BY "+testRole).catch(()=>{});
  await adminPool.query("DROP ROLE IF EXISTS "+testRole).catch(()=>{});
  await adminPool.end();
 }
});
