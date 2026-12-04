import test from "node:test";
import assert from "node:assert/strict";
import { buildModelStoryboardGenerationShots } from "../src/core/model-storyboard-generation.ts";

const storyboard = {
  id: "board-1",
  aspectRatio: "9:16",
  targetDurationSeconds: 8,
  scenes: [{ shots: [{
    id: "shot-1", action: "A craftsperson shapes a clay vessel",
    visualPrompt: "Warm documentary close-up", motionPrompt: "Slow lateral camera move",
    framing: "Close-up", angle: "Eye level", movement: "Slow track",
    cameraBody: "Large-format cinema camera", lens: "35mm anamorphic", aperture: "T2.8",
    cameraHeight: "Eye level", focusTarget: "Subject eyes", depthOfField: "Shallow",
    composition: "Rule of thirds", movementPath: "Slow dolly toward subject",
    lighting: "Soft window light", colorGrade: "Warm highlights, neutral shadows", continuityIn: "Hands enter frame",
    continuityOut: "Vessel turns toward camera", durationSeconds: 8
  }] }]
};

test("maps reviewed model storyboard shots into a non-billable preflight contract", () => {
  const [shot] = buildModelStoryboardGenerationShots(storyboard, {
    provider: "runway", model: "seedance2_5", resolution: "720p"
  });
  assert.equal(shot.id, "shot-1");
  assert.equal(shot.provider, "runway");
  assert.equal(shot.model, "seedance2_5");
  assert.equal(shot.durationSeconds, 8);
  assert.equal(shot.aspectRatio, "9:16");
  assert.equal(shot.audioMode, "none");
  assert.equal(shot.referenceImageCount, 0);
  assert.match(shot.prompt, /ACTION: A craftsperson/);
  assert.match(shot.prompt, /MOTION: Slow lateral/);
  assert.match(shot.prompt, /CAMERA BODY \/ FORMAT: Large-format cinema camera/);
  assert.match(shot.prompt, /LENS \/ FOCAL LENGTH: 35mm anamorphic/);
  assert.match(shot.prompt, /APERTURE: T2.8/);
  assert.match(shot.prompt, /CAMERA MOVEMENT PATH: Slow dolly toward subject/);
  assert.match(shot.prompt, /COLOR GRADE: Warm highlights/);
});

test("rejects empty, oversized, duplicate and invalid storyboard shot sets", () => {
  assert.throws(() => buildModelStoryboardGenerationShots({ ...storyboard, scenes: [] }, {
    provider: "runway", model: "seedance2_5", resolution: "720p"
  }), /1–12/);
  assert.throws(() => buildModelStoryboardGenerationShots({ ...storyboard, scenes: [{ shots: Array.from({ length: 13 }, (_, i) => ({ ...storyboard.scenes[0].shots[0], id: "s-" + i })) }] }, {
    provider: "runway", model: "seedance2_5", resolution: "720p"
  }), /1–12/);
  assert.throws(() => buildModelStoryboardGenerationShots({ ...storyboard, scenes: [{ shots: [{ ...storyboard.scenes[0].shots[0], id: "" }] }] }, {
    provider: "runway", model: "seedance2_5", resolution: "720p"
  }), /unique/);
  assert.throws(() => buildModelStoryboardGenerationShots({ ...storyboard, scenes: [{ shots: [{ ...storyboard.scenes[0].shots[0], durationSeconds: 0 }] }] }, {
    provider: "runway", model: "seedance2_5", resolution: "720p"
  }), /duration/);
  assert.throws(() => buildModelStoryboardGenerationShots({ ...storyboard, scenes: [{ shots: [{ ...storyboard.scenes[0].shots[0], action: "", visualPrompt: "", motionPrompt: "", framing: "", angle: "", movement: "", cameraBody: "", lens: "", aperture: "", cameraHeight: "", focusTarget: "", depthOfField: "", composition: "", movementPath: "", lighting: "", colorGrade: "", continuityIn: "", continuityOut: "" }] }] }, {
    provider: "runway", model: "seedance2_5", resolution: "720p"
  }), /non-empty generation prompt/);
});

test("requires an exact configured provider, model and resolution", () => {
  assert.throws(() => buildModelStoryboardGenerationShots(storyboard, { provider: "", model: "seedance2_5", resolution: "720p" }), /provider and exact model/);
  assert.throws(() => buildModelStoryboardGenerationShots(storyboard, { provider: "runway", model: "", resolution: "720p" }), /provider and exact model/);
  assert.throws(() => buildModelStoryboardGenerationShots(storyboard, { provider: "runway", model: "seedance2_5", resolution: "" }), /resolution/);
});

test("rejects edited shot timing outside the approved storyboard runtime", () => {
  const edited = { ...storyboard, targetDurationSeconds: 20 };
  assert.throws(() => buildModelStoryboardGenerationShots(edited, {
    provider: "runway", model: "seedance2_5", resolution: "720p"
  }), /outside the target runtime/);
});
