import test from "node:test";
import assert from "node:assert/strict";
import { createNeonVideoWorkerContracts, createNeonCloudVideoWorker, createNeonApprovedShotInputResolver } from "../neon-cloud-video-worker.mjs";

const jobId = "123e4567-e89b-42d3-a456-426614174000";
const lease = "223e4567-e89b-42d3-a456-426614174000";
const workerId = "neon-worker";
const projectId = "323e4567-e89b-42d3-a456-426614174000";
function fixture() {
  const calls = [];
  const job = { id: jobId, owner_id: jobId, project_id: projectId, job_type: "video.generate", lease_token: lease };
  const runtime = {
    backend: "neon-postgres",
    queue: {
      async claim() { return job; },
      async renew() { return true; },
      async assertLease() { return true; },
      async defer(...args) { calls.push(["defer", ...args]); return true; },
      async quarantine(...args) { calls.push(["quarantine", ...args]); return true; },
      async recover(limit) { calls.push(["recover", limit]); return 2; }
    },
    submissions: { async prepare(){}, async begin(){}, async record(){}, async markUnknown(){} },
    financials: {
      async settleJob(){ return { balance: 100, adjustment: 0, replayed: false }; },
      async finishVideoJob(args) { calls.push(["finishVideoJob", args]); return true; }
    }
  };
  const quoteCustomerCredits = ({ amountMicros }) => Math.ceil(amountMicros / 10000);
  return { calls, job, runtime, quoteCustomerCredits };
}

test("Neon worker quarantines a claimed job without an authenticated owner/project UUID scope", async () => {
  const f = fixture();
  f.job.project_id = null;
  const contracts = createNeonVideoWorkerContracts({ runtime: f.runtime, workerId, quoteCustomerCredits: f.quoteCustomerCredits });
  assert.equal(await contracts.queue.claim(workerId, 90, ["video.generate"]), null);
  assert.equal(f.calls[0][0], "quarantine");
  assert.equal(f.calls[0][1], jobId);
  assert.equal(f.calls[0][2], workerId);
  assert.equal(f.calls[0][3], lease);
  assert.equal(f.calls[0][4].code, "VIDEO_JOB_SCOPE_INVALID");
});
 
test("Neon worker quarantines a claimed job with a malformed owner identifier", async () => {
  const f = fixture();
  f.job.owner_id = "not-a-uuid";
  const contracts = createNeonVideoWorkerContracts({ runtime: f.runtime, workerId, quoteCustomerCredits: f.quoteCustomerCredits });
  assert.equal(await contracts.queue.claim(workerId, 90, ["video.generate"]), null);
  assert.equal(f.calls[0][0], "quarantine");
  assert.equal(f.calls[0][4].code, "VIDEO_JOB_SCOPE_INVALID");
});

test("Neon worker contracts finalize success with measured credits and provider receipt evidence", async () => {
  const f = fixture();
  const contracts = createNeonVideoWorkerContracts({ runtime: f.runtime, workerId, quoteCustomerCredits: f.quoteCustomerCredits });
  const claimed = await contracts.queue.claim(workerId, 90, ["video.generate"]);
  assert.equal(claimed.id, jobId);
  const output = {
    provider: "runway", model: "gen4.5", providerTaskId: "task-1",
    assetIds: ["asset-1"], actualAmount: 2.5, actualCredits: 40,
    currency: "USD", costEvidenceReference: "provider-receipt-1"
  };
  assert.equal(await contracts.enqueue.finish({
    jobId, workerId, leaseToken: lease, status: "succeeded", output, actualAmount: 2.5
  }), true);
  const [, args] = f.calls[0];
  assert.equal(args.ownerId, jobId);
  assert.equal(args.actualCredits, 250, "customer credits must be derived from the verified USD charge, not provider credits supplied by the adapter");
  assert.equal(args.output.actualCredits, 250, "the settled customer-credit amount must be persisted with the job output");
  assert.equal(args.financialEvidence.evidenceId, "task-1");
  assert.equal(args.financialEvidence.evidenceReference, "provider-receipt-1");
});

test("Neon worker quarantines unverified failures rather than releasing customer credits", async () => {
  const f = fixture();
  const contracts = createNeonVideoWorkerContracts({ runtime: f.runtime, workerId, quoteCustomerCredits: f.quoteCustomerCredits });
  await contracts.queue.claim(workerId, 90, ["video.generate"]);
  const result = await contracts.enqueue.finish({
    jobId, workerId, leaseToken: lease, status: "failed",
    error: { code: "PROVIDER_SUBMISSION_OUTCOME_UNKNOWN", message: "Submission may have reached provider." }
  });
  assert.deepEqual(result, { finished: true, status: "blocked" });
  assert.equal(f.calls[0][0], "quarantine");
  assert.equal(f.calls[0][4].code, "PROVIDER_SUBMISSION_OUTCOME_UNKNOWN");
});

test("Neon worker maps provider polling, recovery and fenced lease operations", async () => {
  const f = fixture();
  const contracts = createNeonVideoWorkerContracts({ runtime: f.runtime, workerId, quoteCustomerCredits: f.quoteCustomerCredits });
  await contracts.queue.claim(workerId, 90, ["video.generate"]);
  assert.equal(await contracts.enqueue.defer({
    jobId, workerId, leaseToken: lease, delaySeconds: 30, reasonCode: "VIDEO_PROVIDER_POLL_DEFERRED"
  }), true);
  assert.equal(await contracts.enqueue.recoverExpiredVideo(25), 2);
  assert.deepEqual(f.calls[0].slice(0, 5), ["defer", jobId, workerId, lease, 30]);
});

test("Neon worker composition fails closed without staging, remote and authorization gates", () => {
  const f = fixture();
  const adapter = {
    provider: "runway", model: "gen4.5",
    async submit(){}, async getStatus(){}, async ingestOutputs(){ return { assetIds: ["asset-1"] }; },
    async resolveActualCost(){ return { amount: 1, actualCredits: 10, currency: "USD", evidenceReference: "receipt" }; }
  };
  assert.throws(() => createNeonCloudVideoWorker({ runtime: f.runtime, workerId, adapters: [adapter], authorizeJob: async()=>true, quoteCustomerCredits: f.quoteCustomerCredits, env: {} }), /staging runtime/);
  const env = { NEON_STAGING_RUNTIME_ENABLED: "true", NEON_STAGING_BRANCH_NAME: "executive-visuals-staging", CLOUD_VIDEO_WORKER_ENABLED: "true", VIDEO_GATEWAY_ENABLED: "true", VIDEO_GATEWAY_ALLOW_REMOTE: "true" };
  assert.throws(() => createNeonCloudVideoWorker({ runtime: f.runtime, workerId, adapters: [adapter], env }), /authorization callback/);
  const worker = createNeonCloudVideoWorker({ runtime: f.runtime, workerId, adapters: [adapter], authorizeJob: async()=>true, quoteCustomerCredits: f.quoteCustomerCredits, env });
  assert.deepEqual(worker.listSupported(), ["runway:gen4.5"]);
});

test("Neon worker fails closed when the deterministic customer-credit quote is asynchronous or invalid", async () => {
  const f = fixture();
  const contracts = createNeonVideoWorkerContracts({
    runtime: f.runtime, workerId, quoteCustomerCredits: async () => 25
  });
  await contracts.queue.claim(workerId, 90, ["video.generate"]);
  await assert.rejects(contracts.enqueue.finish({
    jobId, workerId, leaseToken: lease, status: "succeeded",
    output: { provider: "runway", model: "model-router", providerTaskId: "task-2",
      assetIds: ["asset-1"], actualAmount: 1.25, actualCredits: 1,
      currency: "USD", costEvidenceReference: "receipt-2" }, actualAmount: 1.25
  }), error => error.code === "VIDEO_CUSTOMER_CREDIT_SETTLEMENT_UNRESOLVED");
});

const approvalId = "423e4567-e89b-42d3-a456-426614174000";
const approvedShot = Object.freeze({
  id: "storyboard-shot-1", provider: "runway", model: "gen4.5", prompt: "A sunrise over the city",
  durationSeconds: 5, estimatedCostMicros: 1250000, approvedMaxAmountMicros: 1500000
});
test("Neon approved-shot resolver hydrates provider input and cost ceiling from the immutable scoped approval", async () => {
  const calls = [];
  const resolve = createNeonApprovedShotInputResolver({ approvals: {
    async get(id, scope) {
      calls.push([id, scope]);
      return { id: approvalId, ownerId: jobId, projectId, status: "processing",
        currency: "USD", budgetCeilingMicros: 2000000, shots: [approvedShot] };
    }
  }});
  const input = await resolve({
    job: { id: jobId, owner_id: jobId, project_id: projectId, job_type: "video.generate.shot" },
    input: { approvalId, shotIndex: 0, provider: "untrusted", prompt: "tampered" }
  });
  assert.deepEqual(calls, [[approvalId, { ownerId: jobId, projectId }]]);
  assert.equal(input.provider, "runway");
  assert.equal(input.model, "gen4.5");
  assert.equal(input.prompt, approvedShot.prompt);
  assert.equal(input.estimated_cost.amount, 1.5);
  assert.equal(input.estimated_cost.currency, "USD");
  assert.match(input.requestHash, /^[a-f0-9]{64}$/);
  assert.equal(input.approvalId, approvalId);
  assert.equal(input.shotIndex, 0);
});
test("Neon approved-shot resolver rejects foreign projects, non-processing approvals and out-of-range shots", async () => {
  const approvals = { async get(id, scope) {
    if (scope.projectId !== projectId) throw new Error("unexpected scope");
    return { id: approvalId, ownerId: jobId, projectId: "523e4567-e89b-42d3-a456-426614174000",
      status: "processing", currency: "USD", budgetCeilingMicros: 2000000, shots: [approvedShot] };
  }};
  const resolve = createNeonApprovedShotInputResolver({ approvals });
  await assert.rejects(resolve({
    job: { owner_id: jobId, project_id: projectId, job_type: "video.generate.shot" },
    input: { approvalId, shotIndex: 0 }
  }), error => error.code === "VIDEO_APPROVAL_SCOPE_INVALID");
  const notReady = createNeonApprovedShotInputResolver({ approvals: { async get() {
    return { id: approvalId, ownerId: jobId, projectId, status: "approved_pending_submission",
      currency: "USD", budgetCeilingMicros: 2000000, shots: [approvedShot] };
  }}});
  await assert.rejects(notReady({
    job: { owner_id: jobId, project_id: projectId, job_type: "video.generate.shot" },
    input: { approvalId, shotIndex: 0 }
  }), error => error.code === "VIDEO_APPROVAL_SCOPE_INVALID");
  const validScope = createNeonApprovedShotInputResolver({ approvals: { async get() {
    return { id: approvalId, ownerId: jobId, projectId, status: "processing",
      currency: "USD", budgetCeilingMicros: 2000000, shots: [approvedShot] };
  }}});
  await assert.rejects(validScope({
    job: { owner_id: jobId, project_id: projectId, job_type: "video.generate.shot" },
    input: { approvalId, shotIndex: 1 }
  }), error => error.code === "VIDEO_APPROVAL_SCOPE_INVALID");
});
test("Neon worker claims approved shot jobs only when the scoped approval repository is configured", async () => {
  const f = fixture();
  const claims = [];
  f.runtime.approvals = { async get() { return null; } };
  f.runtime.queue.claim = async (...args) => { claims.push(args); return null; };
  const env = { NEON_STAGING_RUNTIME_ENABLED: "true", NEON_STAGING_BRANCH_NAME: "executive-visuals-staging",
    CLOUD_VIDEO_WORKER_ENABLED: "true", VIDEO_GATEWAY_ENABLED: "true", VIDEO_GATEWAY_ALLOW_REMOTE: "true" };
  const worker = createNeonCloudVideoWorker({ runtime: f.runtime, workerId, adapters: [{
    provider: "runway", model: "gen4.5", async submit(){}, async getStatus(){},
    async ingestOutputs(){ return { assetIds: ["asset-1"] }; },
    async resolveActualCost(){ return { amount: 1, actualCredits: 10, currency: "USD", evidenceReference: "receipt" }; }
  }], authorizeJob: async () => true, quoteCustomerCredits: f.quoteCustomerCredits, env });
  await worker.runCycle({ heartbeatIntervalMs: 1000 });
  assert.deepEqual(claims[0][2], ["video.generate", "video.generate.shot"]);
});
