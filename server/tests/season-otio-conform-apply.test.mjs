import test from "node:test";
import assert from "node:assert/strict";
import { buildSeriesProductionPlan } from "../../src/core/series-production.ts";
import { buildSeasonEditAssembly } from "../../src/core/season-edit-assembly.ts";
import { buildSeasonOpenTimelineIO } from "../../src/core/season-open-timeline-io.ts";
import { reconcileSeasonOpenTimelineIO } from "../../src/core/season-open-timeline-reconciliation.ts";
import { buildSeasonOtioConformPlan } from "../../src/core/season-otio-conform-plan.ts";
import { applyApprovedSeasonOtioConformInMemory } from "../../src/core/season-otio-conform-apply.ts";

function fixture() {
  const series=buildSeriesProductionPlan({
    title:"Northstar Stories",premise:"A short-form documentary series about independent makers.",
    format:"documentary",genre:"Documentary",seasonCount:1,episodesPerSeason:3,
    episodeRuntimeSeconds:60,shotLengthSeconds:10,aspectRatio:"16:9",frameRate:24,
    resolution:"1080p",visualStyle:"Natural cinematic documentary",language:"English",
    voiceMode:"Narration",captions:"English captions",music:"Restrained documentary score",
    cameraLanguage:"Observational handheld",shotComposition:"Naturalistic compositions",
    pacing:"Measured",colorGrade:"Warm neutral"
  });
  const assembly=buildSeasonEditAssembly(series,series.seasons[0].id,"private-project-1",()=>new Date("2026-12-06T13:00:00.000Z"));
  return {assembly,otio:buildSeasonOpenTimelineIO(assembly)};
}
const picture=otio=>otio.tracks.children.find(track=>track.metadata.executive_visuals.lane==="picture");
const approval=(assembly,plan,overrides={})=>({
  approvalId:"approval-001",approvedBy:"owner-001",approvedAt:"2026-12-06T13:30:00.000Z",
  sourceRevisionToken:assembly.sourceRevisionToken,approvedActionIds:plan.actions.map(action=>action.id),...overrides
});

test("approved conform restores missing shots in source order without mutating the imported document",()=>{
  const {assembly,otio}=fixture(),track=picture(otio);
  const removedId=track.children[2].metadata.executive_visuals.shotId;
  track.children.splice(2,1);
  const plan=buildSeasonOtioConformPlan(reconcileSeasonOpenTimelineIO(assembly,otio));
  const before=JSON.stringify(otio);
  const result=applyApprovedSeasonOtioConformInMemory(assembly,otio,plan,approval(assembly,plan));
  assert.equal(JSON.stringify(otio),before);
  assert.equal(result.appliedInMemory,true);
  assert.equal(result.sourceMutated,false);
  assert.equal(result.persisted,false);
  assert.equal(result.mediaImported,false);
  assert.equal(result.providerSubmitted,false);
  assert.equal(result.creditsReserved,false);
  assert.equal(result.publicationApproved,false);
  assert.equal(picture(result.timeline).children.length,assembly.summary.totalShots);
  assert.equal(picture(result.timeline).children[2].metadata.executive_visuals.shotId,removedId);
});

test("approved conform restores expected durations and order while preserving existing media references",()=>{
  const {assembly,otio}=fixture(),track=picture(otio);
  const first=track.children[0],second=track.children[1];
  first.source_range.duration.value+=2;
  [track.children[0],track.children[1]]=[second,first];
  first.source_range.start_time.value=12;
  first.media_references.DEFAULT_MEDIA.name="Approved source media";
  const plan=buildSeasonOtioConformPlan(reconcileSeasonOpenTimelineIO(assembly,otio));
  const result=applyApprovedSeasonOtioConformInMemory(assembly,otio,plan,approval(assembly,plan));
  const clips=picture(result.timeline).children;
  assert.equal(clips[0].metadata.executive_visuals.shotId,first.metadata.executive_visuals.shotId);
  assert.equal(clips[0].source_range.duration.value,assembly.sequence[0].timeline.markers.find(m=>m.id===clips[0].metadata.executive_visuals.shotId).duration.value*24);
  assert.equal(clips[0].source_range.start_time.value,12);
  assert.equal(clips[0].media_references.DEFAULT_MEDIA.name,"Approved source media");
  assert.equal(clips[0].metadata.executive_visuals.recordStartFrame,0);
  assert.equal(clips[0].metadata.executive_visuals.recordEndFrameExclusive,clips[0].source_range.duration.value);
});

test("conform requires explicit approval for every action and rejects duplicate approvals",()=>{
  const {assembly,otio}=fixture();picture(otio).children.splice(0,1);
  const plan=buildSeasonOtioConformPlan(reconcileSeasonOpenTimelineIO(assembly,otio));
  assert.throws(()=>applyApprovedSeasonOtioConformInMemory(assembly,otio,plan,approval(assembly,plan,{approvedActionIds:[]})),/Every conform action/);
  assert.throws(()=>applyApprovedSeasonOtioConformInMemory(assembly,otio,plan,approval(assembly,plan,{approvedActionIds:[...plan.actions.map(a=>a.id),plan.actions[0].id]})),/exactly once/);
});

test("conform rejects stale source revision and timeline changes after review",()=>{
  const {assembly,otio}=fixture();picture(otio).children.splice(0,1);
  const plan=buildSeasonOtioConformPlan(reconcileSeasonOpenTimelineIO(assembly,otio));
  const changed=JSON.parse(JSON.stringify(otio));
  changed.metadata.executive_visuals.sourceRevisionToken="stale";
  assert.throws(()=>applyApprovedSeasonOtioConformInMemory(assembly,changed,plan,approval(assembly,plan)),/changed after conform review/);
  assert.throws(()=>applyApprovedSeasonOtioConformInMemory(assembly,otio,plan,approval(assembly,plan,{sourceRevisionToken:"stale"})),/different source revision/);
});

test("conform rejects blocked plans and unsupported manual-reconstruction actions",()=>{
  const {assembly,otio}=fixture();
  const disabled=JSON.parse(JSON.stringify(otio));picture(disabled).children[0].enabled=false;
  const blocked=buildSeasonOtioConformPlan(reconcileSeasonOpenTimelineIO(assembly,disabled));
  assert.throws(()=>applyApprovedSeasonOtioConformInMemory(assembly,disabled,blocked,approval(assembly,blocked)),/plan is blocked/);
});

test("conform requires a valid approval identity and timestamp",()=>{
  const {assembly,otio}=fixture();picture(otio).children.splice(0,1);
  const plan=buildSeasonOtioConformPlan(reconcileSeasonOpenTimelineIO(assembly,otio));
  assert.throws(()=>applyApprovedSeasonOtioConformInMemory(assembly,otio,plan,approval(assembly,plan,{approvedBy:" "})),/complete, explicit conform approval/);
  assert.throws(()=>applyApprovedSeasonOtioConformInMemory(assembly,otio,plan,approval(assembly,plan,{approvedAt:"not-a-date"})),/timestamp is invalid/);
});


test("approved conform supports legacy Clip.1 timelines without inventing media",()=>{
  const series=buildSeriesProductionPlan({
    title:"Northstar Stories",premise:"A short-form documentary series about independent makers.",
    format:"documentary",genre:"Documentary",seasonCount:1,episodesPerSeason:3,
    episodeRuntimeSeconds:60,shotLengthSeconds:10,aspectRatio:"16:9",frameRate:24,
    resolution:"1080p",visualStyle:"Natural cinematic documentary",language:"English",
    voiceMode:"Narration",captions:"English captions",music:"Restrained documentary score",
    cameraLanguage:"Observational handheld",shotComposition:"Naturalistic compositions",
    pacing:"Measured",colorGrade:"Warm neutral"
  });
  const assembly=buildSeasonEditAssembly(series,series.seasons[0].id,"private-project-1",()=>new Date("2026-12-06T13:00:00.000Z"));
  const otio=buildSeasonOpenTimelineIO(assembly,{clipSchema:"Clip.1"});
  picture(otio).children.splice(0,1);
  const plan=buildSeasonOtioConformPlan(reconcileSeasonOpenTimelineIO(assembly,otio));
  const result=applyApprovedSeasonOtioConformInMemory(assembly,otio,plan,approval(assembly,plan));
  const restored=picture(result.timeline).children[0];
  assert.equal(restored.OTIO_SCHEMA,"Clip.1");
  assert.equal(restored.media_reference.OTIO_SCHEMA,"MissingReference.1");
  assert.equal(restored.metadata.executive_visuals.mediaGenerated,false);
});
