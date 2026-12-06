import test from "node:test";
import assert from "node:assert/strict";
import { buildSeasonProductionPlan } from "../../src/core/series-production.ts";
import { buildSeasonEditAssembly } from "../../src/core/season-edit-assembly.ts";
import { buildSeasonOpenTimelineIO } from "../../src/core/season-open-timeline-io.ts";
import { reconcileSeasonOpenTimelineIO } from "../../src/core/season-open-timeline-reconciliation.ts";
import { buildSeasonOtioConformPlan } from "../../src/core/season-otio-conform-plan.ts";

function fixture() {
  const series = buildSeasonProductionPlan({
    title:"Northstar Stories", premise:"A short-form documentary series about independent makers.",
    format:"documentary", genre:"Documentary", seasonCount:1, episodesPerSeason:3,
    episodeRuntimeSeconds:60, shotLengthSeconds:10, aspectRatio:"16:9", frameRate:24,
    resolution:"1080p", visualStyle:"Natural cinematic documentary", language:"English",
    voiceMode:"Narration", captions:"English captions", music:"Restrained documentary score",
    cameraLanguage:"Observational handheld", shotComposition:"Naturalistic compositions",
    pacing:"Measured", colorGrade:"Warm neutral"
  });
  const assembly=buildSeasonEditAssembly(series,series.seasons[0].id,"private-project-1",()=>new Date("2026-12-06T13:00:00.000Z"));
  return {assembly,otio:buildSeasonOpenTimelineIO(assembly)};
}

test("unchanged OTIO produces a no-op preview that cannot be applied",()=>{
  const {assembly,otio}=fixture();
  const report=reconcileSeasonOpenTimelineIO(assembly,otio);
  const plan=buildSeasonOtioConformPlan(report);
  assert.equal(plan.actionCount,0);
  assert.equal(plan.eligibleForApproval,false);
  assert.equal(plan.sourceRevisionVerified,true);
  assert.equal(plan.executionMode,"preview_only");
  assert.equal(plan.applied,false);
  assert.equal(plan.mediaImported,false);
  assert.equal(plan.providerSubmitted,false);
  assert.equal(plan.creditsReserved,false);
  assert.equal(plan.publicationApproved,false);
});

test("missing shots become deterministic restore actions when source revision matches",()=>{
  const {assembly,otio}=fixture();
  const picture=otio.tracks.children.find(track=>track.metadata.executive_visuals.lane==="picture");
  picture.children.splice(2,1);
  const plan=buildSeasonOtioConformPlan(reconcileSeasonOpenTimelineIO(assembly,otio));
  assert.equal(plan.eligibleForApproval,true);
  assert.equal(plan.actions[0].kind,"restore_missing_shot");
  assert.equal(plan.actions[0].requiresHumanDecision,false);
  assert.equal(plan.actions[0].automaticallyApplicable,false);
  assert.match(plan.actions[0].id,/^restore_missing_shot:/);
});

test("disabled shots require explicit human decision and block approval eligibility",()=>{
  const {assembly,otio}=fixture();
  const picture=otio.tracks.children.find(track=>track.metadata.executive_visuals.lane==="picture");
  picture.children[0].enabled=false;
  const plan=buildSeasonOtioConformPlan(reconcileSeasonOpenTimelineIO(assembly,otio));
  assert.equal(plan.actions[0].kind,"review_disabled_shot");
  assert.equal(plan.actions[0].requiresHumanDecision,true);
  assert.equal(plan.eligibleForApproval,false);
  assert.ok(plan.blockers.some(item=>item.includes("Disabled shots")));
});

test("stale source revision blocks conform approval even when shot identity remains intact",()=>{
  const {assembly,otio}=fixture();
  otio.metadata.executive_visuals.sourceRevisionToken="stale-revision";
  const plan=buildSeasonOtioConformPlan(reconcileSeasonOpenTimelineIO(assembly,otio));
  assert.equal(plan.sourceRevisionVerified,false);
  assert.equal(plan.eligibleForApproval,false);
  assert.ok(plan.blockers.some(item=>item.includes("source revision")));
});

test("unknown IDs, gaps and duplicate IDs become explicit blocked review actions",()=>{
  const {assembly,otio}=fixture();
  const picture=otio.tracks.children.find(track=>track.metadata.executive_visuals.lane==="picture");
  picture.children[0].metadata.executive_visuals.shotId="foreign-shot";
  picture.children.splice(1,0,{
    OTIO_SCHEMA:"Gap.1",
    name:"Unplanned gap",
    source_range:{OTIO_SCHEMA:"TimeRange.1",start_time:{OTIO_SCHEMA:"RationalTime.1",value:0,rate:24},duration:{OTIO_SCHEMA:"RationalTime.1",value:12,rate:24}},
    effects:[],markers:[],metadata:{}
  });
  const plan=buildSeasonOtioConformPlan(reconcileSeasonOpenTimelineIO(assembly,otio));
  assert.equal(plan.eligibleForApproval,false);
  assert.ok(plan.actions.some(item=>item.kind==="review_unknown_clip"));
  assert.ok(plan.actions.some(item=>item.kind==="review_timeline_gap"));
  assert.ok(plan.blockers.length>=2);
});

test("invalid reconciliation reports cannot be promoted into an approval-eligible plan",()=>{
  const {assembly,otio}=fixture();
  const picture=otio.tracks.children.find(track=>track.metadata.executive_visuals.lane==="picture");
  picture.children[1].metadata.executive_visuals.shotId=picture.children[0].metadata.executive_visuals.shotId;
  const plan=buildSeasonOtioConformPlan(reconcileSeasonOpenTimelineIO(assembly,otio));
  assert.equal(plan.eligibleForApproval,false);
  assert.ok(plan.actions.some(item=>item.kind==="resolve_duplicate_shot"));
  assert.ok(plan.blockers.some(item=>item.includes("reconciliation errors")));
});
