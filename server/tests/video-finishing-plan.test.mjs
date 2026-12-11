import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { compileVideoFinishingPlan, resolveVideoFinishingResume } from "../../src/core/video-finishing-plan.ts";

if (!globalThis.crypto) globalThis.crypto = webcrypto;

const source = {
  assetId: "source-asset-01",
  ownerId: "owner-01",
  projectId: "project-01",
  sha256: "a".repeat(64),
  durationSeconds: 12.5
};
const stage = (id, kind, estimatedCostMicros = 1000, reserveCostMicros = 1200) => ({
  id, kind, provider: "runway", model: kind === "edit" ? "aleph2" : "ruby",
  estimatedCostMicros, reserveCostMicros
});
async function plan(steps = [stage("edit-01", "edit"), stage("upscale-01", "upscale"), stage("fps-01", "frame-rate"), stage("hdr-01", "hdr")]) {
  return compileVideoFinishingPlan({ planId: "campaign-01", revision: 2, source, steps, budgetMicros: 10000 });
}
function checkpoint(compiled, stepId, overrides = {}) {
  const step = compiled.steps.find(item => item.id === stepId);
  const attemptNumber = overrides.attemptNumber ?? 1;
  return {
    planHash: compiled.planHash, stepId, idempotencyKey: step.idempotencyKey,
    attemptNumber, attemptIdempotencyKey: step.idempotencyKey + ":attempt:" + attemptNumber,
    status: "succeeded", providerTaskId: "task-" + stepId + "-" + attemptNumber,
    outputAssetId: "output-" + stepId, outputPrivate: true, outputSha256: "b".repeat(64),
    actualCostMicros: 900, costEvidenceId: "usage-" + stepId + "-" + attemptNumber, usageSettled: true,
    ...overrides
  };
}

test("compiles a deterministic immutable plan with chained source and checkpoint inputs", async () => {
  const first = await plan();
  const second = await plan();
  assert.equal(first.planHash, second.planHash);
  assert.equal(first.steps[0].input.kind, "source");
  assert.equal(first.steps[1].input.kind, "checkpoint");
  assert.equal(first.steps[1].input.stageId, "edit-01");
  assert.equal(first.steps[0].idempotencyKey, "video-finish:campaign-01:2:edit-01");
  assert.equal(first.reservedMicros, 4800);
});

test("rejects reservations below estimate and plans above the approved budget", async () => {
  await assert.rejects(() => plan([stage("edit-01", "edit", 2000, 1000)]), /reservation cannot be lower/);
  await assert.rejects(() => compileVideoFinishingPlan({
    planId: "campaign-01", revision: 1, source,
    steps: [stage("edit-01", "edit", 6000, 6000), stage("upscale-01", "upscale", 6000, 6000)],
    budgetMicros: 10000
  }), /exceeds the approved plan budget/);
});

test("rejects out-of-order stages and HDR that is not terminal", async () => {
  await assert.rejects(() => plan([stage("upscale-01", "upscale"), stage("edit-01", "edit")]), /out of order/);
  await assert.rejects(() => plan([stage("hdr-01", "hdr"), stage("upscale-01", "upscale")]), /HDR conversion is a terminal/);
});

test("rejects unverified source digests and unsafe option values", async () => {
  await assert.rejects(() => compileVideoFinishingPlan({
    planId: "campaign-01", revision: 1, source: { ...source, sha256: "not-a-digest" },
    steps: [stage("edit-01", "edit")], budgetMicros: 5000
  }), /verified SHA-256/);
  const cyclic = {}; cyclic.self = cyclic;
  await assert.rejects(() => plan([{ ...stage("edit-01", "edit"), options: cyclic }]), /cyclic reference/);
});

test("accepts provider model identifiers with namespace separators", async () => {
  const compiled = await compileVideoFinishingPlan({
    planId: "campaign-01", revision: 1, source,
    steps: [{ ...stage("edit-01", "edit"), provider: "fal", model: "fal-ai/wan/v2.7" }],
    budgetMicros: 5000
  });
  assert.equal(compiled.steps[0].model, "fal-ai/wan/v2.7");
});

test("freezes nested plan inputs and options against post-compile mutation", async () => {
  const options = { output: { format: "mp4" } };
  const compiled = await compileVideoFinishingPlan({
    planId: "campaign-01", revision: 1, source,
    steps: [{ ...stage("edit-01", "edit"), options }],
    budgetMicros: 5000
  });
  assert.equal(Object.isFrozen(compiled.steps), true);
  assert.equal(Object.isFrozen(compiled.steps[0].input), true);
  assert.equal(Object.isFrozen(compiled.steps[0].options), true);
  assert.equal(Object.isFrozen(compiled.steps[0].options.output), true);
});

test("resumes at the first missing step using the prior private output checkpoint", async () => {
  const compiled = await plan();
  const result = resolveVideoFinishingResume(compiled, [checkpoint(compiled, "edit-01")]);
  assert.equal(result.status, "ready");
  if (result.status !== "ready") return;
  assert.equal(result.step.id, "upscale-01");
  assert.equal(result.inputAssetId, "output-edit-01");
  assert.equal(result.inputAssetSha256, "b".repeat(64));
  assert.equal(result.attemptNumber, 1);
  assert.equal(result.attemptIdempotencyKey, "video-finish:campaign-01:2:upscale-01:attempt:1");
  assert.equal(result.completedSteps, 1);
});

test("blocks replay when a provider task is unresolved or checkpoint plan identity differs", async () => {
  const compiled = await plan();
  const running = resolveVideoFinishingResume(compiled, [checkpoint(compiled, "edit-01", { status: "running" })]);
  assert.equal(running.status, "blocked");
  assert.match(running.reason, /unresolved provider task/);
  const wrongPlan = resolveVideoFinishingResume(compiled, [checkpoint(compiled, "edit-01", { planHash: "c".repeat(64) })]);
  assert.equal(wrongPlan.status, "blocked");
  assert.match(wrongPlan.reason, /different immutable plan revision/);
});

test("blocks later checkpoints when an earlier stage is missing and rejects duplicate stage receipts", async () => {
  const compiled = await plan();
  const gap = resolveVideoFinishingResume(compiled, [checkpoint(compiled, "upscale-01")]);
  assert.equal(gap.status, "blocked");
  assert.match(gap.reason, /later stage checkpoint/);
  const duplicate = resolveVideoFinishingResume(compiled, [
    checkpoint(compiled, "edit-01"), checkpoint(compiled, "edit-01")
  ]);
  assert.equal(duplicate.status, "blocked");
  assert.match(duplicate.reason, /duplicate stage attempt/);
});

test("requires reconciled cost evidence before retrying a failed stage", async () => {
  const compiled = await plan();
  const failed = checkpoint(compiled, "edit-01", {
    status: "failed", retryable: true, usageSettled: false, failureEvidenceId: "failure-01"
  });
  const blocked = resolveVideoFinishingResume(compiled, [failed]);
  assert.equal(blocked.status, "blocked");
  const settled = resolveVideoFinishingResume(compiled, [checkpoint(compiled, "edit-01", {
    status: "failed", retryable: true, usageSettled: true, failureEvidenceId: "failure-01"
  })]);
  assert.equal(settled.status, "ready");
  if (settled.status === "ready") assert.equal(settled.step.id, "edit-01");
});


test("retries a settled failed stage with a distinct attempt key and preserves prior cost", async () => {
  const compiled = await plan();
  const failed = checkpoint(compiled, "edit-01", {
    status: "failed", retryable: true, failureEvidenceId: "failure-01", actualCostMicros: 200
  });
  const retry = resolveVideoFinishingResume(compiled, [failed]);
  assert.equal(retry.status, "ready");
  if (retry.status !== "ready") return;
  assert.equal(retry.attemptNumber, 2);
  assert.equal(retry.attemptIdempotencyKey, "video-finish:campaign-01:2:edit-01:attempt:2");
  assert.equal(retry.actualCostMicros, 200);
  const succeeded = checkpoint(compiled, "edit-01", {
    attemptNumber: 2,
    attemptIdempotencyKey: "video-finish:campaign-01:2:edit-01:attempt:2",
    providerTaskId: "task-edit-retry", outputAssetId: "output-edit-retry", costEvidenceId: "usage-edit-retry", actualCostMicros: 700
  });
  const complete = resolveVideoFinishingResume(compiled, [failed, succeeded]);
  assert.equal(complete.status, "ready");
  if (complete.status === "ready") {
    assert.equal(complete.step.id, "upscale-01");
    assert.equal(complete.inputAssetId, "output-edit-retry");
    assert.equal(complete.actualCostMicros, 900);
  }
});

test("blocks cumulative retry spend above a stage reservation", async () => {
  const compiled = await plan();
  const failed = checkpoint(compiled, "edit-01", {
    status: "failed", retryable: true, failureEvidenceId: "failure-01", actualCostMicros: 700
  });
  const retry = checkpoint(compiled, "edit-01", {
    attemptNumber: 2, attemptIdempotencyKey: "video-finish:campaign-01:2:edit-01:attempt:2",
    providerTaskId: "task-edit-retry", costEvidenceId: "usage-edit-retry", actualCostMicros: 600
  });
  const result = resolveVideoFinishingResume(compiled, [failed, retry]);
  assert.equal(result.status, "blocked");
  assert.match(result.reason, /Cumulative attempts/);
});


test("blocks reuse of provider task and actual-cost evidence across retry attempts", async () => {
  const compiled = await plan();
  const failed = checkpoint(compiled, "edit-01", {
    status: "failed", retryable: true, failureEvidenceId: "failure-01", actualCostMicros: 200
  });
  const replayedEvidence = checkpoint(compiled, "edit-01", {
    attemptNumber: 2, providerTaskId: failed.providerTaskId, costEvidenceId: failed.costEvidenceId
  });
  const result = resolveVideoFinishingResume(compiled, [failed, replayedEvidence]);
  assert.equal(result.status, "blocked");
  assert.match(result.reason, /Provider task identity was reused|Actual-cost evidence was reused/);
});
test("blocks attempt gaps and replay after a successful attempt", async () => {
  const compiled = await plan();
  const gap = checkpoint(compiled, "edit-01", {
    attemptNumber: 2, attemptIdempotencyKey: "video-finish:campaign-01:2:edit-01:attempt:2"
  });
  const missing = resolveVideoFinishingResume(compiled, [gap]);
  assert.equal(missing.status, "blocked");
  assert.match(missing.reason, /attempt history contains a gap/);
  const success = checkpoint(compiled, "edit-01");
  const replay = checkpoint(compiled, "edit-01", {
    attemptNumber: 2, attemptIdempotencyKey: "video-finish:campaign-01:2:edit-01:attempt:2"
  });
  const result = resolveVideoFinishingResume(compiled, [success, replay]);
  assert.equal(result.status, "blocked");
  assert.match(result.reason, /cannot be replayed/);
});

test("returns the final derivative only after every stage has a valid private output and settled cost receipt", async () => {
  const compiled = await plan();
  const result = resolveVideoFinishingResume(compiled, compiled.steps.map(step => checkpoint(compiled, step.id)));
  assert.deepEqual(result, {
    status: "complete", outputAssetId: "output-hdr-01", outputSha256: "b".repeat(64),
    actualCostMicros: 3600, completedSteps: 4
  });
});

test("blocks a retry when prior and failed-stage reconciled spend exceeds the approved budget", async () => {
  const compiled = await plan();
  const constrained = { ...compiled, budgetMicros: 3000 };
  const receipts = [
    checkpoint(compiled, "edit-01"),
    checkpoint(compiled, "upscale-01"),
    checkpoint(compiled, "fps-01"),
    checkpoint(compiled, "hdr-01", {
      status: "failed", retryable: true, usageSettled: true, failureEvidenceId: "failure-01",
      actualCostMicros: 1000
    })
  ];
  const result = resolveVideoFinishingResume(constrained, receipts);
  assert.equal(result.status, "blocked");
  assert.match(result.reason, /exceeds the approved plan budget/);
});

test("blocks a completed stage whose actual cost exceeds its reservation", async () => {
  const compiled = await plan();
  const result = resolveVideoFinishingResume(compiled, [
    checkpoint(compiled, "edit-01", { actualCostMicros: 5000 })
  ]);
  assert.equal(result.status, "blocked");
  assert.match(result.reason, /exceeded its approved per-stage reservation/);
});

test("blocks an output receipt that does not prove private publication", async () => {
  const compiled = await plan();
  const result = resolveVideoFinishingResume(compiled, [
    checkpoint(compiled, "edit-01", { outputPrivate: false })
  ]);
  assert.equal(result.status, "blocked");
  assert.match(result.reason, /private output digest/);
});

test("blocks aggregate actual spend above the approved plan budget", async () => {
  const compiled = await plan();
  const constrained = { ...compiled, budgetMicros: 3000 };
  const receipts = compiled.steps.map(step => checkpoint(compiled, step.id, { actualCostMicros: 1000 }));
  const result = resolveVideoFinishingResume(constrained, receipts);
  assert.equal(result.status, "blocked");
  assert.match(result.reason, /exceeds the approved plan budget/);
});
