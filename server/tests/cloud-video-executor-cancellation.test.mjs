import test from "node:test";
import assert from "node:assert/strict";
import { executeCloudVideoGenerationJob } from "../cloud-video-generation-job-executor.mjs";

const job = {
  id: "223e4567-e89b-42d3-a456-426614174000",
  owner_id: "123e4567-e89b-42d3-a456-426614174000",
  job_type: "video.generate",
  lease_token: "923e4567-e89b-42d3-a456-426614174000",
  estimated_cost: { amount: 2, currency: "USD" },
  input: { provider: "runway", model: "gen4.5", requestHash: "a".repeat(64) }
};

function ledger(state) {
  const calls = [];
  return {
    calls,
    async prepare() { calls.push("prepare"); return state; },
    async begin() { calls.push("begin"); return true; },
    async record() { calls.push("record"); return true; },
    async markUnknown() { calls.push("markUnknown"); return true; }
  };
}

test("cancellation before submission prevents provider preparation and paid POST", async () => {
  const submissions = [];
  const durable = ledger({ state: "prepared", metadata: {} });
  const adapter = {
    provider: "runway", model: "gen4.5",
    async prepareInput() { submissions.push("prepareInput"); return {}; },
    async submit() { submissions.push("submit"); return { taskId: "task-1" }; },
    async getStatus() { throw new Error("must not poll"); }
  };
  await assert.rejects(executeCloudVideoGenerationJob({
    job, workerId: "video-worker", ledger: durable, adapter,
    ingestOutputs: async () => ({ assetIds: ["asset-1"] }),
    resolveActualCost: async () => ({ amount: 0.1, currency: "USD", evidenceReference: "receipt-1" }),
    isCancellationRequested: async () => true
  }), error => error.code === "VIDEO_JOB_CANCELLED_BEFORE_SUBMISSION");
  assert.deepEqual(durable.calls, ["prepare"]);
  assert.deepEqual(submissions, []);
});

test("accepted provider task is cancelled under lease, but unresolved refund remains held for reconciliation", async () => {
  const calls = [];
  const durable = ledger({ state: "submitted", provider_task_id: "provider-task-1", metadata: {} });
  const adapter = {
    provider: "runway", model: "gen4.5",
    async submit() { throw new Error("must not resubmit"); },
    async cancel(taskId, context) {
      calls.push(["cancel", taskId, context.job.id]);
      return { accepted: true };
    },
    async getStatus(taskId, context) {
      calls.push(["status", taskId, context.job.id]);
      return { status: "canceled" };
    }
  };
  await assert.rejects(executeCloudVideoGenerationJob({
    job, workerId: "video-worker", ledger: durable, adapter,
    ingestOutputs: async () => ({ assetIds: ["asset-1"] }),
    resolveActualCost: async () => ({ amount: 0.1, currency: "USD", evidenceReference: "receipt-1" }),
    isCancellationRequested: async () => true
  }), error => error.code === "VIDEO_PROVIDER_CANCELLATION_COST_UNRESOLVED");
  assert.deepEqual(calls, [
    ["cancel", "provider-task-1", job.id],
    ["status", "provider-task-1", job.id]
  ]);
});
