import test from "node:test";
import assert from "node:assert/strict";
import {
  buildSeriesProductionPlan,
  setEpisodeStoryBibleBindings,
  upsertStoryBibleEntry
} from "../../src/core/series-production.ts";
import { buildSeriesSeasonProductionPack } from "../../src/core/series-season-production-pack.ts";

function makeSeries() {
  return buildSeriesProductionPlan({
    title: "Northstar Stories",
    premise: "A short-form documentary series about independent makers.",
    format: "documentary",
    genre: "Documentary",
    seasonCount: 1,
    episodesPerSeason: 2,
    episodeRuntimeSeconds: 60,
    shotLengthSeconds: 10,
    aspectRatio: "16:9",
    frameRate: 24,
    resolution: "1080p",
    visualStyle: "Natural cinematic documentary",
    language: "English",
    voiceMode: "Narration",
    captions: "English captions",
    music: "Restrained documentary score",
    cameraLanguage: "Observational handheld",
    shotComposition: "Naturalistic compositions",
    pacing: "Measured",
    colorGrade: "Warm neutral",
    continuityNotes: "Keep the presenter, wardrobe and locations consistent."
  });
}

function completeDirection(series) {
  for (const season of series.seasons) for (const episode of season.episodes) {
    for (const scene of episode.scenes) for (const shot of scene.shots) {
      shot.prompt = "The maker demonstrates a practical craft at a detailed workbench in soft natural morning light.";
      shot.camera = "Slow controlled dolly-in";
      shot.framing = "Medium close-up";
      shot.movement = "Hands move carefully across the work surface";
      shot.lens = "50mm natural perspective";
    }
  }
  return series;
}

test("builds a portable season package with exact episode, scene, shot and runtime totals", () => {
  const series = completeDirection(makeSeries());
  const season = series.seasons[0];
  const pack = buildSeriesSeasonProductionPack(series, season.id, () => new Date("2026-12-06T12:00:00.000Z"));

  assert.equal(pack.kind, "executive_visuals.series_season_production_pack");
  assert.equal(pack.createdAt, "2026-12-06T12:00:00.000Z");
  assert.equal(pack.season.id, season.id);
  assert.equal(pack.summary.episodeCount, 2);
  assert.equal(pack.summary.sceneCount, season.episodes.reduce((sum, episode) => sum + episode.scenes.length, 0));
  assert.equal(pack.summary.shotCount, season.episodes.reduce((sum, episode) => sum + episode.scenes.reduce((n, scene) => n + scene.shots.length, 0), 0));
  assert.equal(pack.summary.totalRuntimeSeconds, 120);
  assert.equal(pack.summary.totalShotSeconds, 120);
  assert.equal(pack.episodes.length, 2);
  assert.ok(pack.episodes.every(item => item.shotPackage.totalShotSeconds === item.shotPackage.runtimeSeconds));
});

test("carries story-bible continuity rules and approved reference IDs into each episode shot package", () => {
  let series = completeDirection(makeSeries());
  series = upsertStoryBibleEntry(series, {
    kind: "character",
    name: "Mara",
    description: "Recurring presenter with a calm, practical delivery.",
    visualRules: "Keep the same red jacket, hairstyle and natural voice.",
    referenceAssetIds: ["approved-image-asset"],
    tags: ["presenter"]
  });
  const entry = series.storyBible.entries[0];
  const episode = series.seasons[0].episodes[0];
  for (const scene of episode.scenes) for (const shot of scene.shots) {
    series = setEpisodeStoryBibleBindings(series, episode.id, scene.id, shot.id, [entry.id]);
  }

  const pack = buildSeriesSeasonProductionPack(series, series.seasons[0].id);
  const firstShot = pack.episodes[0].shotPackage.shots[0];
  assert.ok(firstShot.continuityContext.some(value => value.includes("Mara") && value.includes("red jacket")));
  assert.ok(firstShot.referenceAssetIds.includes("approved-image-asset"));
  assert.equal(pack.summary.continuityCoveragePercent, 100);
  assert.equal(pack.safeguards.providerSubmitted, false);
  assert.equal(pack.safeguards.creditsReserved, false);
  assert.equal(pack.safeguards.mediaRendered, false);
  assert.equal(pack.safeguards.publicationApproved, false);
});

test("rejects unknown seasons and invalid production structures without exporting partial packs", () => {
  const series = completeDirection(makeSeries());
  assert.throws(() => buildSeriesSeasonProductionPack(series, "foreign-season"), /does not belong/);

  const broken = structuredClone(series);
  broken.seasons[0].episodes[0].scenes[0].shots[0].durationSeconds = 99;
  assert.throws(() => buildSeriesSeasonProductionPack(broken, broken.seasons[0].id), /must be repaired/);
});

test("season export reports planning readiness but never upgrades missing evidence to approval", () => {
  const series = makeSeries();
  const pack = buildSeriesSeasonProductionPack(series, series.seasons[0].id);
  assert.equal(pack.preflight.report.decision, "blocked");
  assert.equal(pack.preflight.report.policy.humanApprovalGranted, false);
  assert.equal(pack.safeguards.planningOnly, true);
  assert.equal(pack.safeguards.providerSubmitted, false);
});
