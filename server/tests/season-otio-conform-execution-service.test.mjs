import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { buildSeriesProductionPlan } from "../../src/core/series-production.ts";
import { buildSeasonEditAssembly } from "../../src/core/season-edit-assembly.ts";
import { buildSeasonOpenTimelineIO } from "../../src/core/season-open-timeline-io.ts";
import { reconcileSeasonOpenTimelineIO } from "../../src/core/season-open-timeline-reconciliation.ts";
import { buildSeasonOtioConformPlan } from "../../src/core/season-otio-conform-plan.ts";
import { createSeasonOtioConformExecutionService } from "../season-otio-conform-execution-service.mjs";

const PROJECT="project-001",ACTOR="actor-001",APPROVAL="approval-001";
const stableJson=value=>Array.isArray(value)?"["+value.map(stableJson).join(",")+"]":
 value&&typeof value==="object"?"{"+Object.keys(value).sort().map(key=>JSON.stringify(key)+":"+stableJson(value[key])).join(",")+"}":JSON.stringify(value);
function fixture(){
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
 const assembly=buildSeasonEditAssembly(series,seasonId,PROJECT,()=>new Date("2026-12-06T13:00:00.000Z"));
 const timeline=buildSeasonOpenTimelineIO(assembly);
 const picture=timeline.tracks.children.find(track=>track.metadata.executive_visuals.lane==="picture");
 picture.children.splice(2,1);
 const plan=buildSeasonOtioConformPlan(reconcileSeasonOpenTimelineIO(assembly,timeline));
 const planFingerprint=createHash("sha256").update(stableJson(plan),"utf8").digest("hex");
 const approval={id:APPROVAL,projectId:PROJECT,seriesId,seasonId,
  sourceRevisionToken:assembly.sourceRevisionToken,planFingerprint,planSnapshot:plan,
  approvedActionIds:plan.actions.map(action=>action.id),approvedBy:ACTOR,
  status:"approved",createdAt:"2026-12-06T13:30:00.000Z"};
 return {series,seriesId,seasonId,timeline,assembly,plan,approval};
}
function serviceFor(fx,{authorized=true,source=fx.series,approval=fx.approval,revisionResult=null}={}){
 const calls={loaded:0,authorized:0,persisted:0,record:null};
 const approvalStore={async get(input){assert.deepEqual(input,{actorId:ACTOR,projectId:PROJECT,approvalId:APPROVAL});return approval;}};
 const revisionStore={async persistApprovedConform(input){calls.persisted++;calls.record=input;return revisionResult||{revision:{id:"revision-001",revision:1,checksum:"a".repeat(64)},duplicate:false};}};
 const service=createSeasonOtioConformExecutionService({
  approvalStore,revisionStore,
  async loadAuthoritativeSeason(input){calls.loaded++;assert.equal(input.projectId,PROJECT);assert.equal(input.seriesId,fx.seriesId);assert.equal(input.seasonId,fx.seasonId);return {projectId:PROJECT,series:source};},
  async authorizeProject(input){calls.authorized++;assert.equal(input.actorId,ACTOR);return authorized;},
  now:()=>new Date("2026-12-06T14:00:00.000Z")
 });
 return {service,calls};
}

test("approved conform reloads authoritative season, rebuilds the plan and atomically persists the approved OTIO snapshot",async()=>{
 const fx=fixture(),{service,calls}=serviceFor(fx);
 const before=JSON.stringify(fx.timeline);
 const result=await service.apply({actorId:ACTOR,projectId:PROJECT,seriesId:fx.seriesId,seasonId:fx.seasonId,
  approvalId:APPROVAL,importedTimeline:fx.timeline,expectedParentRevisionId:null,idempotencyKey:"apply-001"});
 assert.equal(calls.authorized,1);assert.equal(calls.loaded,1);assert.equal(calls.persisted,1);
 assert.equal(JSON.stringify(fx.timeline),before);
 assert.equal(calls.record.actorId,ACTOR);assert.equal(calls.record.approvalId,APPROVAL);
 assert.equal(calls.record.planFingerprint,fx.approval.planFingerprint);
 assert.equal(calls.record.timeline.metadata.executive_visuals.lastConform.persisted,false);
 assert.equal(result.persisted,true);assert.equal(result.sourceMutated,false);
 assert.equal(result.providerSubmitted,false);assert.equal(result.creditsReserved,false);
 assert.equal(result.publicationApproved,false);assert.equal(result.revision.id,"revision-001");
});

test("execution fails closed before loading source or persisting when project authorization fails",async()=>{
 const fx=fixture(),{service,calls}=serviceFor(fx,{authorized:false});
 await assert.rejects(service.apply({actorId:ACTOR,projectId:PROJECT,seriesId:fx.seriesId,seasonId:fx.seasonId,
  approvalId:APPROVAL,importedTimeline:fx.timeline,idempotencyKey:"apply-002"}),e=>e.code==="OTIO_PROJECT_FORBIDDEN");
 assert.equal(calls.loaded,0);assert.equal(calls.persisted,0);
});

test("execution rejects stale authoritative source revisions before persistence",async()=>{
 const fx=fixture(),changed=structuredClone(fx.series);changed.updatedAt="2026-12-06T14:01:00.000Z";
 const {service,calls}=serviceFor(fx,{source:changed});
 await assert.rejects(service.apply({actorId:ACTOR,projectId:PROJECT,seriesId:fx.seriesId,seasonId:fx.seasonId,
  approvalId:APPROVAL,importedTimeline:fx.timeline,idempotencyKey:"apply-003"}),e=>e.code==="OTIO_APPROVAL_STALE");
 assert.equal(calls.persisted,0);
});

test("execution rejects an approval for a different action plan or revoked approval",async()=>{
 const fx=fixture();
 const wrong={...fx.approval,planFingerprint:"b".repeat(64)};
 const a=serviceFor(fx,{approval:wrong});
 await assert.rejects(a.service.apply({actorId:ACTOR,projectId:PROJECT,seriesId:fx.seriesId,seasonId:fx.seasonId,
  approvalId:APPROVAL,importedTimeline:fx.timeline,idempotencyKey:"apply-004"}),e=>e.code==="OTIO_APPROVAL_PLAN_MISMATCH");
 const revoked=serviceFor(fx,{approval:{...fx.approval,status:"revoked"}});
 await assert.rejects(revoked.service.apply({actorId:ACTOR,projectId:PROJECT,seriesId:fx.seriesId,seasonId:fx.seasonId,
  approvalId:APPROVAL,importedTimeline:fx.timeline,idempotencyKey:"apply-005"}),e=>e.code==="OTIO_APPROVAL_NOT_CONSUMABLE");
 assert.equal(a.calls.persisted,0);assert.equal(revoked.calls.persisted,0);
});

test("execution supports safe idempotent replay after the approval has been consumed",async()=>{
 const fx=fixture(),consumed={...fx.approval,status:"consumed"};
 const duplicate={revision:{id:"revision-001",revision:1,checksum:"a".repeat(64)},duplicate:true};
 const {service,calls}=serviceFor(fx,{approval:consumed,revisionResult:duplicate});
 const result=await service.apply({actorId:ACTOR,projectId:PROJECT,seriesId:fx.seriesId,seasonId:fx.seasonId,
  approvalId:APPROVAL,importedTimeline:fx.timeline,idempotencyKey:"apply-001"});
 assert.equal(result.duplicate,true);assert.equal(result.revision.id,"revision-001");
 assert.equal(calls.persisted,1);
});
