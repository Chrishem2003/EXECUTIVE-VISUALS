import test from "node:test";
import assert from "node:assert/strict";
import { buildShotRevisionPlan } from "./shot-revision-plan.ts";

const shots = [
  { id: "shot-01", scene: "Arrival", action: "Wide exterior of the studio", camera: "Crane wide", lens: "24mm", movement: "Slow descend", lighting: "Golden hour", duration: 5 },
  { id: "shot-02", scene: "Arrival", action: "Presenter enters through the door", camera: "Medium tracking", lens: "35mm", movement: "Track left to right", lighting: "Soft warm key", duration: 6 },
  { id: "shot-03", scene: "Interview", action: "Presenter speaks to camera", camera: "Locked close-up", lens: "50mm", movement: "Static", lighting: "Soft key", duration: 8 },
  { id: "shot-04", scene: "Interview", action: "Cutaway of the product", camera: "Macro detail", lens: "90mm", movement: "Slow push", lighting: "Controlled highlights", duration: 4 }
];

test("creates a single-shot revision with neighboring shots used only as context", () => {
  const plan = buildShotRevisionPlan({ shots, shotId: "shot-02", changeRequest: "Make the entrance feel more confident and premium." });
  assert.equal(plan.scope, "single-shot");
  assert.equal(plan.targetShotId, "shot-02");
  assert.equal(plan.target.action, "Presenter enters through the door");
  assert.equal(plan.target.durationSeconds, 6);
  assert.deepEqual(plan.contextShotIds, ["shot-01", "shot-03"]);
  assert.deepEqual(plan.unchangedShotIds, ["shot-01", "shot-03", "shot-04"]);
  assert.equal(plan.providerSubmitted, false);
  assert.equal(plan.pricingStatus, "not-quoted");
  assert.equal(plan.estimatedCost, null);
  assert.equal(plan.requiresFreshPreflight, true);
  assert.match(plan.prompt, /SINGLE TARGET ONLY/);
  assert.match(plan.prompt, /TARGET SHOT CURRENT DIRECTION/);
  assert.match(plan.prompt, /Action: Presenter enters through the door/);
  assert.match(plan.prompt, /Do not rewrite, regenerate, reorder, retime/);
  assert.match(plan.prompt, /PREVIOUS SHOT shot-01/);
  assert.match(plan.prompt, /NEXT SHOT shot-03 \(scene boundary\)/);
});

test("allows an isolated revision without adjacent context", () => {
  const plan = buildShotRevisionPlan({ shots, shotId: "shot-03", changeRequest: "Replace the line delivery.", neighborCount: 0 });
  assert.deepEqual(plan.contextShotIds, []);
  assert.deepEqual(plan.unchangedShotIds, ["shot-01", "shot-02", "shot-04"]);
  assert.match(plan.prompt, /No adjacent context shots are available/);
});

test("rejects missing or ambiguous targets and duplicate shot IDs", () => {
  assert.throws(() => buildShotRevisionPlan({ shots, shotId: "missing", changeRequest: "Change the angle." }), error => error.code === "REVISION_SHOT_NOT_FOUND");
  assert.throws(() => buildShotRevisionPlan({ shots: [...shots, shots[0]], shotId: "shot-01", changeRequest: "Change the angle." }), /unique/);
});

test("requires a bounded non-empty change request", () => {
  assert.throws(() => buildShotRevisionPlan({ shots, shotId: "shot-01", changeRequest: " " }), error => error.code === "REVISION_REQUEST_REQUIRED");
  assert.throws(() => buildShotRevisionPlan({ shots, shotId: "shot-01", changeRequest: "x".repeat(2001) }), error => error.code === "REVISION_REQUEST_TOO_LONG");
});

test("rejects invalid preserve fields and excessive neighbor windows", () => {
  assert.throws(() => buildShotRevisionPlan({ shots, shotId: "shot-01", changeRequest: "Change the angle.", preserve: ["identity", "unexpected"] }), /Unsupported continuity fields/);
  assert.throws(() => buildShotRevisionPlan({ shots, shotId: "shot-01", changeRequest: "Change the angle.", neighborCount: 3 }), /neighborCount/);
});

test("validates collection bounds and malformed shot records", () => {
  assert.throws(() => buildShotRevisionPlan({ shots: [], shotId: "shot-01", changeRequest: "Change it." }), RangeError);
  assert.throws(() => buildShotRevisionPlan({ shots: Array(501).fill({ id: "x" }), shotId: "x", changeRequest: "Change it." }), RangeError);
  assert.throws(() => buildShotRevisionPlan({ shots: [{ id: "", scene: "", action: "" }], shotId: "", changeRequest: "Change it." }), /stable ID/);
});
