import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { buildSeriesProductionPlan } from "../../src/core/series-production.ts";
import { buildSeasonEditAssembly } from "../../src/core/season-edit-assembly.ts";
import { buildSeasonOpenTimelineIO } from "../../src/core/season-open-timeline-io.ts";
import { reconcileSeasonOpenTimelineIO } from "../../src/core/season-open-timeline-reconciliation.ts";
import { buildSeasonOtioConformPlan } from "../../src/core/season-otio-conform-plan.ts";
import { createCorePostgresProjectRepository } from "../core-postgres-project-repository.mjs";
import { createSeasonOtioConformApprovalStore } from "../season-otio-conform-approval-store.mjs";
import { createSeasonOtioConformRevisionStore } from "../season-otio-conform-revision-store.mjs";
import { createSeasonOtioConformExecutionService } from "../season-otio-conform-execution-service.mjs";
import { createCorePostgresSeasonOtioDependencies } from "../core-postgres-season-otio-dependencies.mjs";
import { createCorePostgresSeasonOtioConformExecutionApi } from "../core-postgres-season-otio-execution-api.mjs";

const connectionString=process.env.CORE_POSTGRES_TEST_URL;
test("PostgreSQL Series Producer source → approval → authorized OTIO conform → immutable revision → idempotent replay",{skip:!connectionString},async()=>{
 const pool=new Pool({connectionString,max:2,ssl:false});
 const repository=createCorePostgresProjectRepository(pool);
 const approvalStore=createSeasonOtioConformApprovalStore(pool);
 const revisionStore=createSeasonOtioConformRevisionStore(pool);
 const actorId="batch362-actor-"+randomUUID(),projectId="batch362-project-"+randomUUID();
 try{
  await repository.ensureActorIdentity(actorId,{email:actorId+"@example.invalid",authSource:"supabase"});
  await repository.createProject(actorId,{id:projectId,name:"Batch 362 OTIO integration",description:"Disposable end-to-end integration fixture",settings:{}});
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
  await repository.saveWorkspaceDocument(actorId,projectId,{seriesProductionPlans:{[seriesId]:series}},0);

  const assembly=buildSeasonEditAssembly(series,seasonId,projectId,()=>new Date("2026-12-06T13:00:00.000Z"));
  const timeline=buildSeasonOpenTimelineIO(assembly);
  const picture=timeline.tracks.children.find(track=>track.metadata.executive_visuals.lane==="picture");
  assert.ok(picture&&picture.children.length>2,"fixture should contain multiple picture clips");
  picture.children.splice(2,1);
  const report=reconcileSeasonOpenTimelineIO(assembly,timeline);
  const plan=buildSeasonOtioConformPlan(report);
  assert.equal(plan.eligibleForApproval,true);
  assert.equal(plan.blockers.length,0);
  const created=await approvalStore.create({
   actorId,projectId,seriesId,seasonId,sourceRevisionToken:assembly.sourceRevisionToken,
   plan,idempotencyKey:"batch362-approval-"+randomUUID()
  });
  assert.ok(created.approval?.id);

  const dependencies=createCorePostgresSeasonOtioDependencies({repository});
  const service=createSeasonOtioConformExecutionService({
   approvalStore,revisionStore,...dependencies,now:()=>new Date("2026-12-06T14:00:00.000Z")
  });
  const api=createCorePostgresSeasonOtioConformExecutionApi({service,revisionStore,repository});
  const path=`/api/core-postgres/projects/${projectId}/series/${seriesId}/seasons/${seasonId}/otio-conform/apply`;
  const body={approvalId:created.approval.id,importedTimeline:timeline,expectedParentRevisionId:null,idempotencyKey:"batch362-apply-"+randomUUID()};
  const request={method:"POST",path,user:{id:actorId,email:actorId+"@example.invalid"},readJson:async()=>body};
  const applied=await api.handle(request);
  assert.equal(applied.status,201);
  assert.equal(applied.body.persisted,true);
  assert.equal(applied.body.sourceMutated,false);
  assert.equal(applied.body.providerSubmitted,false);
  assert.equal(applied.body.creditsReserved,false);
  assert.equal(applied.body.publicationApproved,false);
  assert.equal(applied.body.revision.revision,1);

  const consumedApproval=await approvalStore.get({actorId,projectId,approvalId:created.approval.id});
  assert.equal(consumedApproval.status,"consumed");
  assert.equal(typeof approvalStore.consume,"undefined","approval consumption must not be exposed as a standalone transition");

  const history=await api.handle({method:"GET",path:path.replace("/apply","/revisions"),user:request.user,readJson:async()=>({})});
  assert.equal(history.status,200);
  assert.equal(history.body.revisions.length,1);
  assert.equal(history.body.revisions[0].approvalId,created.approval.id);

  const replay=await api.handle(request);
  assert.equal(replay.status,200);
  assert.equal(replay.body.duplicate,true);
  assert.equal(replay.body.revision.id,applied.body.revision.id);
  const persisted=await revisionStore.list({actorId,projectId,seriesId,seasonId});
  assert.equal(persisted.length,1);
 }finally{
  await pool.end();
 }
});
