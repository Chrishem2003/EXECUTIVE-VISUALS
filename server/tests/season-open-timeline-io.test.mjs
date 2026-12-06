import test from "node:test";
import assert from "node:assert/strict";
import { buildSeriesProductionPlan } from "../../src/core/series-production.ts";
import { buildSeasonEditAssembly } from "../../src/core/season-edit-assembly.ts";
import { buildSeasonOpenTimelineIO } from "../../src/core/season-open-timeline-io.ts";

function makeSeries() {
  return buildSeriesProductionPlan({
    title:"Northstar Stories", premise:"A short-form documentary series about independent makers.",
    format:"documentary", genre:"Documentary", seasonCount:1, episodesPerSeason:3,
    episodeRuntimeSeconds:60, shotLengthSeconds:10, aspectRatio:"16:9", frameRate:24,
    resolution:"1080p", visualStyle:"Natural cinematic documentary", language:"English",
    voiceMode:"Narration", captions:"English captions", music:"Restrained documentary score",
    cameraLanguage:"Observational handheld", shotComposition:"Naturalistic compositions",
    pacing:"Measured", colorGrade:"Warm neutral"
  });
}
function makeAssembly() {
  const series=makeSeries();
  return buildSeasonEditAssembly(series,series.seasons[0].id,"private-project-1",()=>new Date("2026-12-06T13:00:00.000Z"));
}

test("exports a valid OTIO timeline with a frame-accurate offline clip for every planned shot",()=>{
  const assembly=makeAssembly(),otio=buildSeasonOpenTimelineIO(assembly);
  assert.equal(otio.OTIO_SCHEMA,"Timeline.1");
  assert.equal(otio.tracks.OTIO_SCHEMA,"Stack.1");
  assert.equal(otio.name,"Northstar Stories — Season 1");
  assert.equal(otio.global_start_time.value,0);
  const picture=otio.tracks.children.find(track=>track.metadata.executive_visuals.lane==="picture");
  assert.ok(picture);
  assert.equal(picture.kind,"Video");
  assert.equal(picture.children.length,assembly.summary.totalShots);
  assert.equal(picture.children.length,assembly.summary.totalShots);
  assert.equal(picture.children[0].source_range.duration.rate,24);
  assert.equal(picture.children[0].source_range.duration.value,Math.round(assembly.sequence[0].timeline.markers.find(marker=>marker.color==="#29a38b").duration.value*24));
  assert.equal(picture.children[0].OTIO_SCHEMA,"Clip.2");
  assert.equal(picture.children[0].active_media_reference_key,"DEFAULT_MEDIA");
  assert.equal(picture.children[0].media_references.DEFAULT_MEDIA.OTIO_SCHEMA,"MissingReference.1");
  assert.equal(picture.children[0].media_references.DEFAULT_MEDIA.metadata.executive_visuals.planningPlaceholder,true);
  assert.equal(otio.metadata.executive_visuals.clipSchema,"Clip.2");
  assert.equal(otio.metadata.executive_visuals.sourceRevisionToken,assembly.sourceRevisionToken);
  assert.equal(otio.tracks.metadata.executive_visuals.sourceRevisionToken,assembly.sourceRevisionToken);
  assert.equal(picture.children[0].metadata.executive_visuals.mediaGenerated,false);
  const episodeOneShotCount=assembly.sequence[0].timeline.markers.filter(marker=>marker.color==="#29a38b").length;
  assert.equal(picture.children[episodeOneShotCount].metadata.executive_visuals.episodeNumber,2);
  assert.equal(picture.children[episodeOneShotCount].metadata.executive_visuals.recordStartFrame,1440);
  assert.equal(otio.metadata.executive_visuals.summary.exportedShotClipCount,assembly.summary.totalShots);
});

test("exports separate picture, audio, captions and overlays lanes without inventing media",()=>{
  const otio=buildSeasonOpenTimelineIO(makeAssembly());
  const lanes=otio.tracks.children.map(track=>track.metadata.executive_visuals.lane);
  assert.deepEqual(lanes,["picture","overlays","captions","audio"]);
  assert.equal(otio.tracks.children.find(track=>track.metadata.executive_visuals.lane==="audio").kind,"Audio");
  assert.equal(otio.tracks.children.find(track=>track.metadata.executive_visuals.lane==="audio").children.length,0);
  assert.equal(otio.tracks.children.find(track=>track.metadata.executive_visuals.lane==="captions").children.length,0);
  const json=JSON.stringify(otio);
  assert.ok(!json.includes("target_url"));
  assert.ok(!json.includes("file://"));
  assert.equal(otio.metadata.executive_visuals.mediaRendered,false);
  assert.equal(otio.metadata.executive_visuals.providerSubmitted,false);
  assert.equal(otio.metadata.executive_visuals.creditsReserved,false);
});

test("rejects episode gaps and inconsistent season totals",()=>{
  const assembly=makeAssembly();
  assembly.sequence[1].startFrame+=1;
  assert.throws(()=>buildSeasonOpenTimelineIO(assembly),/gapless/);
  const other=makeAssembly();
  other.summary.totalFrames+=24;
  assert.throws(()=>buildSeasonOpenTimelineIO(other),/totals/);
});

test("rejects missing shot markers and cross-project episode timelines",()=>{
  const noShots=makeAssembly();
  noShots.sequence[0].timeline.markers=noShots.sequence[0].timeline.markers.filter(marker=>marker.color!=="#29a38b");
  assert.throws(()=>buildSeasonOpenTimelineIO(noShots),/no shot markers/);
  const foreign=makeAssembly();
  foreign.sequence[0].timeline.projectId="another-project";
  assert.throws(()=>buildSeasonOpenTimelineIO(foreign),/private project/);
});

test("rejects malformed non-contiguous shot markers",()=>{
  const assembly=makeAssembly();
  const shot=assembly.sequence[0].timeline.markers.find(marker=>marker.color==="#29a38b");
  shot.start.value+=1;
  assert.throws(()=>buildSeasonOpenTimelineIO(assembly),/non-contiguous/);
});


test("exports legacy Clip.1 schema when requested for older OTIO readers",()=>{
  const assembly=makeAssembly(),otio=buildSeasonOpenTimelineIO(assembly,{clipSchema:"Clip.1"});
  const pictureTrack=otio.tracks.children.find(track=>track.metadata.executive_visuals.lane==="picture");
  assert.ok(pictureTrack);
  assert.equal(pictureTrack.children[0].OTIO_SCHEMA,"Clip.1");
  assert.equal(pictureTrack.children[0].media_reference.OTIO_SCHEMA,"MissingReference.1");
  assert.equal("media_references" in pictureTrack.children[0],false);
  assert.equal(otio.metadata.executive_visuals.clipSchema,"Clip.1");
});

test("rejects an unsupported OTIO clip schema option",()=>{
  assert.throws(()=>buildSeasonOpenTimelineIO(makeAssembly(),{clipSchema:"Clip.3"}),/supported OpenTimelineIO clip schema/);
});


function reverseObjectKeys(value) {
  if(Array.isArray(value))return value.map(reverseObjectKeys);
  if(value&&typeof value==="object")return Object.fromEntries(Object.keys(value).reverse().map(key=>[key,reverseObjectKeys(value[key])]));
  return value;
}

test("source revision token is stable when JSON object key order changes",()=>{
  const original=makeSeries(),reordered=reverseObjectKeys(JSON.parse(JSON.stringify(original)));
  const first=buildSeasonEditAssembly(original,original.seasons[0].id,"private-project-1",()=>new Date("2026-12-06T13:00:00.000Z"));
  const second=buildSeasonEditAssembly(reordered,reordered.seasons[0].id,"private-project-1",()=>new Date("2026-12-06T13:00:00.000Z"));
  assert.match(first.sourceRevisionToken,/^fnv1a64c-v1-[0-9a-f]{16}$/);
  assert.equal(first.sourceRevisionToken,second.sourceRevisionToken);
});

test("source revision token includes season arcs and creative brief changes",()=>{
  const series=makeSeries(),seasonId=series.seasons[0].id;
  const first=buildSeasonEditAssembly(series,seasonId,"private-project-1");
  series.seasonArcs={...(series.seasonArcs||{}),[seasonId]:"A newly approved season arc."};
  const second=buildSeasonEditAssembly(series,seasonId,"private-project-1");
  assert.notEqual(first.sourceRevisionToken,second.sourceRevisionToken);
});
