import test from "node:test";
import assert from "node:assert/strict";
import { buildSeriesProductionPlan } from "../../src/core/series-production.ts";
import { buildSeasonEditAssembly } from "../../src/core/season-edit-assembly.ts";

function makeSeries() {
  return buildSeriesProductionPlan({
    title:"Northstar Stories", premise:"A short-form documentary series about independent makers.",
    format:"documentary", genre:"Documentary", seasonCount:1, episodesPerSeason:3,
    episodeRuntimeSeconds:60, shotLengthSeconds:10, aspectRatio:"16:9", frameRate:24,
    resolution:"1080p", visualStyle:"Natural cinematic documentary", language:"English",
    voiceMode:"Narration", captions:"English captions", music:"Restrained documentary score",
    cameraLanguage:"Observational handheld", shotComposition:"Naturalistic compositions",
    pacing:"Measured", colorGrade:"Warm neutral",
    continuityNotes:"Keep the presenter, wardrobe and locations consistent."
  });
}
function completeDirection(series) {
  for (const season of series.seasons) for (const episode of season.episodes)
    for (const scene of episode.scenes) for (const shot of scene.shots) {
      shot.prompt="The maker demonstrates a practical craft at a detailed workbench in soft natural morning light.";
      shot.camera="Slow controlled dolly-in"; shot.framing="Medium close-up";
      shot.movement="Hands move carefully across the work surface"; shot.lens="50mm natural perspective";
    }
  return series;
}
test("assembles every episode timeline into one gapless season sequence and edit decision list",()=>{
  const series=completeDirection(makeSeries()),season=series.seasons[0];
  const assembly=buildSeasonEditAssembly(series,season.id,"cloud-project-1",()=>new Date("2026-12-06T13:00:00.000Z"));
  assert.equal(assembly.kind,"executive_visuals.season_edit_assembly");
  assert.equal(assembly.createdAt,"2026-12-06T13:00:00.000Z");
  assert.equal(assembly.projectId,"cloud-project-1");
  assert.equal(assembly.summary.episodeCount,3);
  assert.equal(assembly.summary.totalRuntimeSeconds,180);
  assert.equal(assembly.summary.totalFrames,4320);
  assert.equal(assembly.sequence[0].startFrame,0);
  assert.equal(assembly.sequence[1].startFrame,1440);
  assert.equal(assembly.sequence[2].startFrame,2880);
  assert.equal(assembly.sequence[2].endFrameExclusive,4320);
  assert.deepEqual(assembly.editDecisionList.map(item=>item.transition),["cut","cut","cut"]);
  assert.ok(assembly.sequence.every(item=>item.timeline.projectId==="cloud-project-1"));
  assert.ok(assembly.sequence.every(item=>item.timeline.tracks.length===4));
});
test("uses the series master frame rate for record offsets while preserving native episode rates",()=>{
  const series=completeDirection(makeSeries());
  series.seasons[0].episodes[1].overrides={frameRate:30};
  const assembly=buildSeasonEditAssembly(series,series.seasons[0].id,"project");
  assert.equal(assembly.masterFrameRate.numerator,24);
  assert.equal(assembly.sequence[1].sourceFrameRate.numerator,30);
  assert.equal(assembly.sequence[1].startFrame,1440);
  assert.equal(assembly.sequence[1].durationFrames,1440);
});
test("rejects mixed aspect ratios instead of creating an incompatible master sequence",()=>{
  const series=completeDirection(makeSeries());
  series.seasons[0].episodes[1].overrides={aspectRatio:"9:16"};
  assert.throws(()=>buildSeasonEditAssembly(series,series.seasons[0].id,"project"),/same aspect ratio/);
});
test("rejects invalid project or season identity and never claims to render or publish media",()=>{
  const series=completeDirection(makeSeries()),seasonId=series.seasons[0].id;
  assert.throws(()=>buildSeasonEditAssembly(series,seasonId,""),/cloud project/);
  assert.throws(()=>buildSeasonEditAssembly(series,"foreign-season","project"),/does not belong/);
  const assembly=buildSeasonEditAssembly(series,seasonId,"project");
  assert.equal(assembly.safeguards.planningOnly,true);
  assert.equal(assembly.safeguards.mediaCopied,false);
  assert.equal(assembly.safeguards.mediaRendered,false);
  assert.equal(assembly.safeguards.providerSubmitted,false);
  assert.equal(assembly.safeguards.creditsReserved,false);
  assert.equal(assembly.safeguards.publicationApproved,false);
});
