import test from "node:test";
import assert from "node:assert/strict";
import { startNeonStagingWorkerProcess } from "../neon-staging-worker-process.mjs";
import { approvedNeonStagingIdentity, approvedNeonWorkerDatabaseUrl } from "./fixtures/neon-staging-identity.mjs";

const baseEnv = {
  ...approvedNeonStagingIdentity,
  NEON_DATABASE_URL: approvedNeonWorkerDatabaseUrl,
  NEON_WORKER_DATABASE_URL: approvedNeonWorkerDatabaseUrl,
  NEON_WORKER_STORAGE_ENDPOINT: "https://br-rapid-cherry-bemy096c.storage.c-9.us-east-2.aws.neon.tech",
  NEON_WORKER_STORAGE_REGION: "us-east-2",
  NEON_WORKER_STORAGE_ACCESS_KEY_ID: "worker-storage-key-id",
  NEON_WORKER_STORAGE_SECRET_ACCESS_KEY: "worker-storage-secret-key",
  NEON_WORKER_STORAGE_BUCKET: "executive-visuals-media",
  NEON_STAGING_WORKER_PROCESS_ENABLED: "true",
  NEON_STAGING_RUNTIME_ENABLED: "true",
  NEON_CUSTOMER_CREDITS_PER_USD: "100",
  NEON_CUSTOMER_TARGET_MARGIN_BPS: "3000",
  NEON_CUSTOMER_PAYMENT_FEE_BPS: "0",
  NEON_CUSTOMER_SUPPORT_RESERVE_BPS: "0"
};
const provider = {
  adapters: [{ provider: "fal", model: "fal-ai/wan/v2.7/text-to-video" }],
  storage: { async checkReadiness() { return { ready: true }; } },
  authorizeJob: async () => true
};
function processStub() {
  const handlers = new Map();
  return {
    handlers, output: "", exitCode: 0,
    once(event, handler) { handlers.set(event, handler); },
    removeListener(event, handler) { if (handlers.get(event) === handler) handlers.delete(event); },
    stdout: { write(value) { this.last = value; } },
    stderr: { write(value) { this.last = value; } }
  };
}

test("dedicated Neon worker remains inert until its explicit process gate is enabled", async () => {
  let providerCalls = 0;
  await assert.rejects(startNeonStagingWorkerProcess({
    env: { ...baseEnv, NEON_STAGING_WORKER_PROCESS_ENABLED: "false" },
    processRef: null,
    createProviderAdapters() { providerCalls++; return provider; }
  }), /NEON_STAGING_WORKER_PROCESS_ENABLED=true/);
  assert.equal(providerCalls, 0);
});

test("starts only after durable Neon worker and private-storage readiness pass", async () => {
  const proc = processStub();
  let received, started = 0, closed = 0;
  const runtime = {
    async checkReadiness() { return { workerReady: true, storage: { ready: true }, branch: "staging" }; },
    async startVideoWorker() { started++; return { started: true }; },
    async close() { closed++; }
  };
  const worker = await startNeonStagingWorkerProcess({
    env: baseEnv, processRef: proc, workerId: "worker-test",
    createProviderAdapters() { return provider; },
    async createRuntime(args) { received = args; return runtime; }
  });
  assert.equal(started, 1);
  assert.equal(received.includeStorage, true);
  assert.equal(received.quoteCustomerCredits({ currency: "USD", amountMicros: 1250000 }), 179);
  assert.deepEqual(received.workerAdapters, provider.adapters);
  assert.equal(received.workerAuthorizeJob, provider.authorizeJob);
  assert.equal(received.workerId, "worker-test");
  assert.equal(proc.handlers.has("SIGTERM"), true);
  assert.match(proc.stdout.last, /worker-test/);
  await worker.close();
  assert.equal(closed, 1);
  assert.equal(proc.handlers.size, 0);
});

test("fails closed and closes the runtime when staging readiness is incomplete", async () => {
  let closed = 0;
  await assert.rejects(startNeonStagingWorkerProcess({
    env: baseEnv, processRef: null,
    createProviderAdapters() { return provider; },
    async createRuntime() {
      return {
        async checkReadiness() { return { workerReady: false, storage: { ready: false } }; },
        async close() { closed++; }
      };
    }
  }), /enabled worker, PostgreSQL, financial ledger, queue and private storage/);
  assert.equal(closed, 1);
});

test("validates worker polling and recovery limits before starting", async () => {
  let runtimeCreated = false;
  await assert.rejects(startNeonStagingWorkerProcess({
    env: { ...baseEnv, NEON_WORKER_IDLE_POLL_MS: "1" },
    processRef: null,
    createProviderAdapters() { return provider; },
    async createRuntime() { runtimeCreated = true; return {}; }
  }), /NEON_WORKER_IDLE_POLL_MS/);
  assert.equal(runtimeCreated, false);
});


test("starts the default-off transformation worker only when its dedicated gate and readiness are enabled", async () => {
  const proc = processStub();
  const transformationProvider = {
    adapters: [],
    transformation: { runwayAdapter: {} },
    storage: { async checkReadiness() { return { ready: true }; } },
    authorizeJob: async () => true,
    authorizeSubmit: async () => true
  };
  let received, videoStarted = 0, transformationStarted = 0, closed = 0;
  const runtime = {
    async checkReadiness() { return { transformationWorkerReady: true, workerReady: false, storage: { ready: true }, branch: "staging" }; },
    async startVideoWorker() { videoStarted++; return { started: true }; },
    async startTransformationWorker() { transformationStarted++; return { started: true }; },
    async close() { closed++; }
  };
  const worker = await startNeonStagingWorkerProcess({
    env: { ...baseEnv, NEON_VIDEO_TRANSFORMATION_WORKER_ENABLED: "true", RUNWAY_ALEPH2_ENABLED: "true", RUNWAY_API_USAGE_ENABLED: "true" },
    processRef: proc, workerId: "worker-transform-test",
    createProviderAdapters() { return transformationProvider; },
    async createRuntime(args) { received = args; return runtime; }
  });
  assert.equal(videoStarted, 0, "transformation-only mode must not start the generic generation worker");
  assert.equal(transformationStarted, 1);
  assert.equal(received.transformationProvider, transformationProvider);
  assert.equal(received.transformationWorkerId, "worker-transform-test-transformation");
  assert.equal(typeof received.createTransformationDependencies, "function");
  assert.match(proc.stdout.last, /transformationWorker.*started/);
  await worker.close();
  assert.equal(closed, 1);
});
