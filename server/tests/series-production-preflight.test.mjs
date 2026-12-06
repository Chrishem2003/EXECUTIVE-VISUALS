import test from "node:test";
import assert from "node:assert/strict";
import { buildSeriesProductionPlan } from "../../src/core/series-production.ts";
import { buildSeriesProductionPreflight } from "../../src/core/series-production-preflight.ts";

const makePlan = () => buildSeriesProductionPlan({
  title: "Northstar Stories",
  premise: "A short-form documentary series about independent makers.",
  format: "documentary",
  genre: "Documentary",
  seasonCount: 1,
  episodesPerSeason: 1,
  episodeRuntimeSeconds: 30,
  shotLengthSeconds: 6,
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
  colorGrade: "Warm neutral"
});

test("preflight never claims a complete production from planning data alone", () => {
  const result = buildSeriesProductionPreflight(makePlan());
  assert.equal(result.report.decision, "blocked");
  assert.equal(result.report.counts.notRun, 5);
  assert.equal(result.report.policy.humanApprovalGranted, false);
  assert.equal(result.providerSubmitted, false);
  assert.equal(result.creditsReserved, false);
  assert.equal(result.mediaRendered, false);
  assert.equal(result.publicationApproved, false);
});

test("valid structure passes only the sequence gate while evidence gaps remain visible", () => {
  const result = buildSeriesProductionPreflight(makePlan());
  assert.equal(result.report.checks.find(check => check.id === "sequence")?.status, "passed");
  for (const id of ["source_media", "rights", "captions", "audio", "delivery"]) {
    assert.equal(result.report.checks.find(check => check.id === id)?.status, "not_run");
  }
});

test("placeholder shot direction is blocked and does not become production ready", () => {
  const plan = makePlan();
  const result = buildSeriesProductionPreflight(plan);
  assert.ok(result.shots);
  assert.ok(result.shots?.blockerCount > 0);
  assert.equal(result.report.checks.find(check => check.id === "shot_capability")?.status, "blocked");
  assert.equal(result.report.policy.humanApprovalGranted, false);
});

test("complete creative direction does not falsely pass engine compatibility", () => {
  const plan = makePlan();
  for (const season of plan.seasons) for (const episode of season.episodes) for (const scene of episode.scenes) for (const shot of scene.shots) {
    shot.prompt = "A documentary maker demonstrates the craft at a detailed workbench in natural morning light.";
    shot.camera = "Slow controlled dolly-in";
    shot.framing = "Medium close-up";
    shot.movement = "Hands move carefully across the work surface";
    shot.lens = "50mm natural perspective";
  }
  const result = buildSeriesProductionPreflight(plan);
  assert.equal(result.shots?.readyShotCount, result.shots?.shotCount);
  assert.equal(result.report.checks.find(check => check.id === "shot_capability")?.status, "review");
  assert.match(result.report.checks.find(check => check.id === "shot_capability")?.summary, /Engine compatibility remains unverified/);
});

test("missing story bible keeps continuity in review rather than passing", () => {
  const result = buildSeriesProductionPreflight(makePlan());
  assert.equal(result.report.checks.find(check => check.id === "continuity")?.status, "review");
});

test("malformed sequence fails closed", () => {
  const plan = makePlan();
  plan.seasons[0].episodes[0].scenes[0].shots[0].durationSeconds = 99;
  const result = buildSeriesProductionPreflight(plan);
  assert.equal(result.report.checks.find(check => check.id === "sequence")?.status, "blocked");
  assert.equal(result.continuity, null);
  assert.equal(result.shots, null);
  assert.equal(result.report.decision, "blocked");
});


function makeReferencedPlan() {
  const plan = makePlan();
  const entry = {
    id: "character-1", kind: "character", name: "Lead maker",
    description: "The recurring documentary presenter.",
    visualRules: "Preserve face, hairstyle and wardrobe across every episode.",
    referenceAssetIds: ["asset-character-1"], tags: ["lead"],
    createdAt: "2026-12-06T00:00:00.000Z", updatedAt: "2026-12-06T00:00:00.000Z"
  };
  plan.storyBible = { version: 1, entries: [entry], globalRules: "Maintain documentary realism.", updatedAt: entry.updatedAt };
  for (const season of plan.seasons) for (const episode of season.episodes) for (const scene of episode.scenes) {
    scene.storyBibleEntryIds = [entry.id];
    for (const shot of scene.shots) {
      shot.storyBibleEntryIds = [entry.id];
      shot.prompt = "The presenter demonstrates a practical craft at a detailed workbench in soft natural morning light.";
      shot.camera = "Slow controlled dolly-in";
      shot.framing = "Medium close-up";
      shot.movement = "Hands move carefully across the work surface";
      shot.lens = "50mm natural perspective";
    }
  }
  return plan;
}

test("verified private-project image references can satisfy the continuity evidence gate", () => {
  const result = buildSeriesProductionPreflight(makeReferencedPlan(), {
    assetCatalogueAvailable: true,
    projectId: "private-project-1",
    assets: [{ id: "asset-character-1", mediaType: "image/png", projectId: "private-project-1" }]
  });
  assert.equal(result.referenceAssets?.valid, true);
  assert.equal(result.referenceAssets?.resolvedReferences, 1);
  assert.equal(result.referenceAssetCatalogueAvailable, true);
  assert.equal(result.report.checks.find(check => check.id === "continuity")?.status, "passed");
});

test("missing, non-image and cross-project references block continuity preflight", () => {
  const plan = makeReferencedPlan();
  plan.storyBible.entries[0].referenceAssetIds = ["missing-image", "wrong-media", "foreign-image"];
  const result = buildSeriesProductionPreflight(plan, {
    assetCatalogueAvailable: true,
    projectId: "private-project-1",
    assets: [
      { id: "wrong-media", mediaType: "video/mp4", projectId: "private-project-1" },
      { id: "foreign-image", mediaType: "image/jpeg", projectId: "another-project" }
    ]
  });
  assert.equal(result.referenceAssets?.valid, false);
  assert.deepEqual(result.referenceAssets?.missingAssetIds, ["missing-image"]);
  assert.deepEqual(result.referenceAssets?.nonImageAssetIds, ["wrong-media"]);
  assert.deepEqual(result.referenceAssets?.crossProjectAssetIds, ["foreign-image"]);
  assert.equal(result.report.checks.find(check => check.id === "continuity")?.status, "blocked");
  assert.ok(result.report.checks.find(check => check.id === "continuity")?.findings.some(item => item.code === "REFERENCE_ASSET_CROSS_PROJECT"));
});

test("saved references remain review-only when the private asset catalogue is unavailable", () => {
  const result = buildSeriesProductionPreflight(makeReferencedPlan(), { assetCatalogueAvailable: false });
  assert.equal(result.referenceAssets, null);
  assert.equal(result.referenceAssetCatalogueAvailable, false);
  assert.equal(result.report.checks.find(check => check.id === "continuity")?.status, "review");
  assert.ok(result.report.checks.find(check => check.id === "continuity")?.findings.some(item => item.code === "REFERENCE_ASSET_CATALOGUE_UNAVAILABLE"));
});

test("an empty reference set does not fabricate a private asset verification result", () => {
  const result = buildSeriesProductionPreflight(makePlan(), { assetCatalogueAvailable: true, projectId: "private-project-1", assets: [] });
  assert.equal(result.referenceAssets?.valid, true);
  assert.equal(result.referenceAssets?.totalReferences, 0);
  assert.equal(result.referenceAssetCatalogueAvailable, true);
});
