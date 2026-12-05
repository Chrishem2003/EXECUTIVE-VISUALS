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
  assert.equal(result.report.decision, "review_required");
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
  assert.ok(result.shots!.blockerCount > 0);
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
  assert.equal(result.shots!.readyShotCount, result.shots!.shotCount);
  assert.equal(result.report.checks.find(check => check.id === "shot_capability")?.status, "review");
  assert.match(result.report.checks.find(check => check.id === "shot_capability")!.summary, /Engine compatibility remains unverified/);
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
