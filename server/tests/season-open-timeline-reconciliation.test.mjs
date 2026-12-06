import test from "node:test";
import assert from "node:assert/strict";
import { buildSeriesProductionPlan } from "../../src/core/series-production.ts";
import { buildSeasonEditAssembly } from "../../src/core/season-edit-assembly.ts";
import { buildSeasonOpenTimelineIO } from "../../src/core/season-open-timeline-io.ts";
import { reconcileSeasonOpenTimelineIO } from "../../src/core/season-open-timeline-reconciliation.ts";

function fixture() {
  const series = buildSeriesProductionPlan({
    title:"Northstar Stories", premise:"A short-form documentary series about independent makers.",
    format:"documentary", genre:"Documentary", seasonCount:1, episodesPerSeason:3,
    episodeRuntimeSeconds:60, shotLengthSeconds:10, aspectRatio:"16:9", frameRate:24,
    resolution:"1080p", visualStyle:"Natural cinematic documentary", language:"English",
    voiceMode:"Narration", captions:"English captions", music:"Restrained documentary score",
    cameraLanguage:"Observational handheld", shotComposition:"Naturalistic compositions",
    pacing:"Measured", colorGrade:"Warm neutral"
  });
  const assembly=buildSeasonEditAssembly(series,series.seasons[0].id,"private-project-1",()=>new Date("2026-12-06T13:00:00.000Z"));
  return {series,assembly,otio:buildSeasonOpenTimelineIO(assembly)};
}
const picture=otio=>otio.tracks.children.find(track=>track.metadata.executive_visuals.lane==="picture");

test("round-trips an unchanged season OTIO document with no editorial differences",()=>{
  const {assembly,otio}=fixture();
  const report=reconcileSeasonOpenTimelineIO(assembly,otio);
  assert.equal(report.valid,true);
  assert.equal(report.hasChanges,false);
  assert.equal(report.sourceRevisionMatches,true);
  assert.equal(report.expectedShotCount,assembly.summary.totalShots);
  assert.equal(report.importedClipCount,assembly.summary.totalShots);
  assert.equal(report.matchedShotCount,assembly.summary.totalShots);
  assert.deepEqual(report.missingShotIds,[]);
  assert.deepEqual(report.durationChanges,[]);
  assert.deepEqual(report.reorderedShots,[]);
  assert.equal(report.applied,false);
  assert.equal(report.mediaImported,false);
  assert.equal(report.providerSubmitted,false);
  assert.equal(report.creditsReserved,false);
  assert.equal(report.publicationApproved,false);
});

test("reports trimmed and reordered clips by stable shot identity",()=>{
  const {assembly,otio}=fixture(),track=picture(otio);
  track.children[0].source_range.duration.value+=1;
  [track.children[1],track.children[2]]=[track.children[2],track.children[1]];
  const report=reconcileSeasonOpenTimelineIO(assembly,otio);
  assert.equal(report.valid,true);
  assert.equal(report.hasChanges,true);
  assert.equal(report.durationChanges.length,1);
  assert.equal(report.durationChanges[0].frameDelta,1);
  assert.ok(report.reorderedShots.length>=2);
  assert.equal(report.applied,false);
});

test("reports removed shots, unknown additions and clips with stripped metadata",()=>{
  const {assembly,otio}=fixture(),track=picture(otio);
  track.children.splice(0,1);
  track.children.push({
    OTIO_SCHEMA:"Clip.1",name:"External insert",source_range:{OTIO_SCHEMA:"TimeRange.1",start_time:{OTIO_SCHEMA:"RationalTime.1",value:0,rate:24},duration:{OTIO_SCHEMA:"RationalTime.1",value:24,rate:24}},
    media_reference:{OTIO_SCHEMA:"MissingReference.1",name:"External media",available_range:null,metadata:{}},
    effects:[],markers:[],metadata:{executive_visuals:{shotId:"external-shot",episodeId:assembly.sequence[0].episodeId}}
  });
  const second=track.children[1];
  const unmappedName="External editor clip";
  second.metadata={};
  second.name=unmappedName;
  const report=reconcileSeasonOpenTimelineIO(assembly,otio);
  assert.ok(report.missingShotIds.length>=2);
  assert.deepEqual(report.unknownClipIds,["external-shot"]);
  assert.deepEqual(report.unmappedClipNames,[unmappedName]);
  assert.ok(report.warnings.length>=2);
});

test("rejects a foreign project or season before reconciliation",()=>{
  const {assembly,otio}=fixture();
  otio.metadata.executive_visuals.projectId="another-private-project";
  assert.throws(()=>reconcileSeasonOpenTimelineIO(assembly,otio),/different private project/);
  const second=fixture();
  second.otio.metadata.executive_visuals.season.id="another-season";
  assert.throws(()=>reconcileSeasonOpenTimelineIO(second.assembly,second.otio),/different season/);
});

test("duplicate shot IDs are surfaced as a blocking reconciliation issue",()=>{
  const {assembly,otio}=fixture(),track=picture(otio);
  track.children[1].metadata.executive_visuals.shotId=track.children[0].metadata.executive_visuals.shotId;
  const report=reconcileSeasonOpenTimelineIO(assembly,otio);
  assert.equal(report.valid,false);
  assert.deepEqual(report.duplicateShotIds,[track.children[0].metadata.executive_visuals.shotId]);
  assert.ok(report.issues[0].includes("duplicate shot IDs"));
});

test("rejects malformed clip timing and non-OTIO input",()=>{
  const {assembly,otio}=fixture();
  picture(otio).children[0].source_range.duration.rate=0;
  assert.throws(()=>reconcileSeasonOpenTimelineIO(assembly,otio),/positive rational duration/);
  assert.throws(()=>reconcileSeasonOpenTimelineIO(assembly,{OTIO_SCHEMA:"Timeline.2"}),/Timeline.1/);
});

test("editorial reconciliation never imports media or authorizes paid work",()=>{
  const {assembly,otio}=fixture();
  const report=reconcileSeasonOpenTimelineIO(assembly,otio);
  assert.equal(report.requiresHumanReview,true);
  assert.equal(report.applied,false);
  assert.equal(report.mediaImported,false);
  assert.equal(report.providerSubmitted,false);
  assert.equal(report.creditsReserved,false);
  assert.equal(report.publicationApproved,false);
});


test("accepts current Clip.2 schema and falls back to stack-level project identity",()=>{
  const {assembly,otio}=fixture();
  otio.tracks.children.forEach(track=>track.children?.forEach(clip=>{clip.OTIO_SCHEMA="Clip.2";}));
  delete otio.metadata.executive_visuals.projectId;
  delete otio.metadata.executive_visuals.series;
  delete otio.metadata.executive_visuals.season;
  const report=reconcileSeasonOpenTimelineIO(assembly,otio);
  assert.equal(report.valid,true);
  assert.equal(report.hasChanges,false);
  assert.equal(report.warnings.length,0);
});

test("rejects a foreign project when root identity was removed but stack identity remains",()=>{
  const {assembly,otio}=fixture();
  delete otio.metadata.executive_visuals.projectId;
  otio.tracks.metadata.executive_visuals.projectId="foreign-project";
  assert.throws(()=>reconcileSeasonOpenTimelineIO(assembly,otio),/different private project/);
});


test("accounts for explicit timeline gaps and reports their shifted record positions",()=>{
  const {assembly,otio}=fixture(),track=picture(otio);
  track.children.unshift({
    OTIO_SCHEMA:"Gap.1",name:"Editorial gap",
    source_range:{OTIO_SCHEMA:"TimeRange.1",start_time:{OTIO_SCHEMA:"RationalTime.1",value:0,rate:24},duration:{OTIO_SCHEMA:"RationalTime.1",value:24,rate:24}},
    effects:[],markers:[],metadata:{}
  });
  const report=reconcileSeasonOpenTimelineIO(assembly,otio);
  assert.deepEqual(report.gaps,[{startFrame:0,durationFrames:24}]);
  assert.equal(report.reorderedShots[0].startFrameDelta,24);
  assert.ok(report.warnings.some(item=>item.includes("timeline gap")));
});

test("requires manual conform for OTIO transition overlaps",()=>{
  const {assembly,otio}=fixture(),track=picture(otio);
  track.children.splice(1,0,{
    OTIO_SCHEMA:"Transition.1",name:"Cross Dissolve",
    transition_type:"SMPTE_Dissolve",
    in_offset:{OTIO_SCHEMA:"RationalTime.1",value:6,rate:24},
    out_offset:{OTIO_SCHEMA:"RationalTime.1",value:6,rate:24},
    metadata:{},markers:[]
  });
  assert.throws(()=>reconcileSeasonOpenTimelineIO(assembly,otio),/Transition overlaps need manual conform/);
});


test("recovers stable shot identity from the clip label when an editor strips custom metadata",()=>{
  const {assembly,otio}=fixture(),track=picture(otio);
  const expectedId=track.children[0].metadata.executive_visuals.shotId;
  track.children[0].metadata={};
  const report=reconcileSeasonOpenTimelineIO(assembly,otio);
  assert.equal(report.valid,true);
  assert.equal(report.nameFallbackClipCount,1);
  assert.equal(report.matchedShotCount,assembly.summary.totalShots);
  assert.deepEqual(report.missingShotIds,[]);
  assert.ok(report.warnings.some(item=>item.includes("stable ID embedded in the clip name")));
  assert.equal(track.children[0].name.includes("[EVSHOT:"+expectedId+"]"),true);
});


test("flags an OTIO export whose source plan changed after export",()=>{
  const {series,otio}=fixture();
  series.seasons[0].episodes[0].scenes[0].shots[0].prompt+=" Updated creative direction after export.";
  const currentAssembly=buildSeasonEditAssembly(series,series.seasons[0].id,"private-project-1",()=>new Date("2026-12-06T14:00:00.000Z"));
  const report=reconcileSeasonOpenTimelineIO(currentAssembly,otio);
  assert.equal(report.sourceRevisionMatches,false);
  assert.equal(report.hasChanges,true);
  assert.ok(report.warnings.some(item=>item.includes("plan changed after this OTIO was exported")));
  assert.equal(report.applied,false);
});

test("warns when both timeline and stack source revision tokens were stripped",()=>{
  const {assembly,otio}=fixture();
  delete otio.metadata.executive_visuals.sourceRevisionToken;
  delete otio.tracks.metadata.executive_visuals.sourceRevisionToken;
  const report=reconcileSeasonOpenTimelineIO(assembly,otio);
  assert.equal(report.sourceRevisionMatches,null);
  assert.ok(report.warnings.some(item=>item.includes("source revision token is missing")));
});


test("rejects conflicting root and stack project, series or season identities",()=>{
  for(const field of ["projectId","seriesId","seasonId"]){
    const {assembly,otio}=fixture();
    const stack=otio.tracks.metadata.executive_visuals;
    const expected=field==="projectId"?"private-project-1":field==="seriesId"?assembly.series.id:assembly.season.id;
    const rootField=field==="seriesId"?"series":field==="seasonId"?"season":null;
    if(rootField)otio.metadata.executive_visuals[rootField].id=expected;
    else otio.metadata.executive_visuals.projectId=expected;
    stack[field]="foreign-"+field;
    assert.throws(()=>reconcileSeasonOpenTimelineIO(assembly,otio),/different|conflicting/);
  }
});

test("marks source revision stale when root and stack tokens conflict",()=>{
  const {assembly,otio}=fixture();
  otio.metadata.executive_visuals.sourceRevisionToken=assembly.sourceRevisionToken;
  otio.tracks.metadata.executive_visuals.sourceRevisionToken="fnv1a64c-v1-0000000000000000";
  const report=reconcileSeasonOpenTimelineIO(assembly,otio);
  assert.equal(report.sourceRevisionMatches,false);
  assert.equal(report.hasChanges,true);
  assert.ok(report.warnings.some(item=>item.includes("revision metadata conflicts")));
});


test("disabled clips retain their timeline duration and sequence position during reconciliation",()=>{
  const {assembly,otio}=fixture(),track=picture(otio);
  const disabledId=track.children[0].metadata.executive_visuals.shotId;
  track.children[0].enabled=false;
  const report=reconcileSeasonOpenTimelineIO(assembly,otio);
  assert.equal(report.valid,true);
  assert.deepEqual(report.disabledShotIds,[disabledId]);
  assert.ok(report.missingShotIds.includes(disabledId));
  assert.equal(report.reorderedShots.length,0);
  assert.equal(report.durationChanges.length,0);
  assert.ok(report.warnings.some(item=>item.includes("1 shot(s) are disabled")));
});

test("disabled clips cannot bypass rational timing validation",()=>{
  const {assembly,otio}=fixture(),clip=picture(otio).children[0];
  clip.enabled=false;
  clip.source_range.duration.rate=0;
  assert.throws(()=>reconcileSeasonOpenTimelineIO(assembly,otio),/positive rational duration/);
});


test("disabled foreign shot identities are reported as unknown and cannot disappear from review",()=>{
  const {assembly,otio}=fixture(),clip=picture(otio).children[0];
  clip.enabled=false;
  clip.metadata.executive_visuals.shotId="foreign-disabled-shot";
  const report=reconcileSeasonOpenTimelineIO(assembly,otio);
  assert.deepEqual(report.disabledShotIds,["foreign-disabled-shot"]);
  assert.deepEqual(report.unknownClipIds,["foreign-disabled-shot"]);
  assert.equal(report.matchedShotCount,assembly.summary.totalShots-1);
  assert.ok(report.warnings.some(item=>item.includes("not in the selected season")));
});

test("duplicate shot identities are detected across disabled and enabled clips",()=>{
  const {assembly,otio}=fixture(),track=picture(otio);
  const duplicateId=track.children[0].metadata.executive_visuals.shotId;
  track.children[0].enabled=false;
  track.children[1].metadata.executive_visuals.shotId=duplicateId;
  const report=reconcileSeasonOpenTimelineIO(assembly,otio);
  assert.equal(report.valid,false);
  assert.deepEqual(report.duplicateShotIds,[duplicateId]);
  assert.ok(report.issues[0].includes("duplicate shot IDs"));
});
