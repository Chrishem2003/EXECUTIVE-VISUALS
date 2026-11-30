import test from "node:test";
import assert from "node:assert/strict";
import { executeCloudVideoGenerationJob } from "../cloud-video-generation-job-executor.mjs";

function fixture({ reserve = async () => ({ reservationId: "reservation-1" }) } = {}) {
  const calls = [];
  const job = {
    id: "video-job-1", owner_id: "owner-1", job_type: "video.generate",
    lease_token: "923e4567-e89b-42d3-a456-426614174000",
    estimated_cost: { amount: 1, currency: "USD" },
    input: { provider: "replicate", model: "owner/video-model", requestHash: "a".repeat(64) }
  };
  const ledger = {
    async prepare() { calls.push("prepare"); return { state: "prepared", metadata: {} }; },
    async begin() { calls.push("begin"); return true; },
    async record() { calls.push("record"); return true; },
    async markUnknown() { calls.push("unknown"); return true; }
  };
  const customerCredits = {
    async reserveJob(args) { calls.push(["reserve", args]); return reserve(args); },
    async settleJob(args) { calls.push(["settle", args]); return { balance: 940, adjustment: 5, replayed: false }; }
  };
  const adapter = {
    provider: "replicate", model: "owner/video-model",
    async preflight(_input, context) {
      calls.push("preflight");
      assert.equal(context.job.estimated_cost.amount, 1);
      return { provider: "replicate", model: "owner/video-model", billable: false, estimatedUsd: 0.2,
        customerAmountUsd: 0.6, grossMargin: 0.55, estimatedCredits: 60,
        maximumProviderCostUsd: 1, maximumCustomerAmountUsd: 2.65,
        maximumCustomerCredits: 265, maximumGrossMargin: 0.55, pricingVersion: "rate-v1", commercialPolicySnapshot: { provider: "replicate", model: "owner/video-model", operation: "video.generate", operatingCostUsd: 0.01, paymentFeeRate: 0.03, paymentFeeFixedUsd: 0.1, targetGrossMargin: 0.55, minimumMarkup: 0.25, creditsPerUsd: 100 }, currency: "USD" };
    },
    async submit() { calls.push("submit"); return { taskId: "replicate-task-1", status: "queued" }; },
    async getStatus() { return { status: "succeeded", outputUrls: ["https://replicate.delivery/output.mp4"] }; },
    async ingestOutputs() { return { assetIds: ["private-asset-1"] }; },
    async resolveActualCost(args) {
      calls.push(["cost", args.commercialPolicySnapshot, args.pricingVersionSnapshot]);
      return { amount: 0.2, currency: "USD", model: "owner/video-model", actualCredits: 55,
        evidenceReference: "replicate:owner/video-model:replicate-task-1:rate-v1" };
    }
  };
  return { calls, job, ledger, customerCredits, adapter };
}

test("premium provider reserves customer selling-price credits before submission and settles against receipt", async () => {
  const f = fixture();
  const result = await executeCloudVideoGenerationJob({
    job: f.job, workerId: "worker-1", ledger: f.ledger, adapter: f.adapter,
    customerCredits: f.customerCredits,
    assertLease: async () => true
  });
  const reserveIndex = f.calls.findIndex(x => Array.isArray(x) && x[0] === "reserve");
  const beginIndex = f.calls.indexOf("begin");
  const submitIndex = f.calls.indexOf("submit");
  const settleIndex = f.calls.findIndex(x => Array.isArray(x) && x[0] === "settle");
  assert.ok(reserveIndex >= 0 && reserveIndex < beginIndex && beginIndex < submitIndex);
  assert.ok(settleIndex > submitIndex);
  assert.equal(f.calls[reserveIndex][1].credits, 265, "reserve the customer price at the full approved provider spend ceiling, not only the expected usage");
  assert.equal(f.calls[reserveIndex][1].idempotencyKey, "video-generation:video-job-1");
  assert.equal(f.calls[settleIndex][1].actualCredits, 55);
  const costCall = f.calls.find(x => Array.isArray(x) && x[0] === "cost");
  assert.equal(costCall[2], "rate-v1", "settlement must use the exact rate card approved before provider submission");
  assert.equal(costCall[1].targetGrossMargin, 0.55, "settlement must use the immutable policy approved before provider submission");
  assert.equal(result.customerCreditSettlement.balance, 940);
  assert.equal(result.actualCredits, 55);
});

test("premium provider never submits when atomic customer credit reservation fails", async () => {
  const f = fixture({ reserve: async () => { throw new Error("insufficient credits"); } });
  await assert.rejects(
    () => executeCloudVideoGenerationJob({
      job: f.job, workerId: "worker-1", ledger: f.ledger, adapter: f.adapter,
      customerCredits: f.customerCredits, assertLease: async () => true
    }),
    error => error.code === "VIDEO_CUSTOMER_CREDIT_RESERVATION_FAILED"
  );
  assert.equal(f.calls.includes("submit"), false);
  assert.equal(f.calls.includes("begin"), false);
});


test("FAL and Luma fail closed without exact-model commercial preflight", async () => {
  for (const provider of ["fal", "luma"]) {
    const f = fixture();
    f.job.input.provider = provider;
    f.job.input.model = provider + "-model";
    f.adapter.provider = provider;
    f.adapter.model = provider + "-model";
    f.adapter.preflight = undefined;
    await assert.rejects(
      () => executeCloudVideoGenerationJob({
        job: f.job, workerId: "worker-1", ledger: f.ledger, adapter: f.adapter,
        customerCredits: f.customerCredits, assertLease: async () => true
      }),
      error => error.code === "VIDEO_PREFLIGHT_REQUIRED"
    );
    assert.equal(f.calls.includes("submit"), false);
  }
});

test("Runway fails closed unless its approved workflow quote already reserved customer credits", async () => {
  const f = fixture();
  f.job.input.provider = "runway";
  f.job.input.model = "gen4.5";
  f.adapter.provider = "runway";
  f.adapter.model = "gen4.5";
  await assert.rejects(
    () => executeCloudVideoGenerationJob({
      job: f.job, workerId: "worker-1", ledger: f.ledger, adapter: f.adapter,
      customerCredits: f.customerCredits, assertLease: async () => true
    }),
    error => error.code === "VIDEO_WORKFLOW_CREDIT_QUOTE_REQUIRED"
  );
  assert.equal(f.calls.includes("submit"), false);
});


test("already-submitted FAL jobs can still be polled without a new preflight or second reservation", async () => {
  const f = fixture();
  f.job.input.provider = "fal";
  f.job.input.model = "fal-ai/test";
  f.adapter.provider = "fal";
  f.adapter.model = "fal-ai/test";
  f.adapter.preflight = undefined;
  f.ledger.prepare = async () => ({ state: "submitted", provider_task_id: "fal-task-1", metadata: {} });
  f.adapter.getStatus = async () => ({ status: "running" });
  await assert.rejects(
    () => executeCloudVideoGenerationJob({
      job: f.job, workerId: "worker-1", ledger: f.ledger, adapter: f.adapter,
      customerCredits: f.customerCredits, assertLease: async () => true
    }),
    error => error.code === "VIDEO_PROVIDER_POLL_DEFERRED"
  );
  assert.equal(f.calls.some(x => Array.isArray(x) && x[0] === "reserve"), false);
  assert.equal(f.calls.includes("submit"), false);
});
