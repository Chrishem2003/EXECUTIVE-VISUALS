import test from "node:test";
import assert from "node:assert/strict";
import { startNeonStagingWorkerProcess } from "../neon-staging-worker-process.mjs";
import { approvedNeonStagingIdentity } from "./fixtures/neon-staging-identity.mjs";

const env = {
  ...approvedNeonStagingIdentity,
  NEON_STAGING_WORKER_PROCESS_ENABLED: "true",
  NEON_STAGING_RUNTIME_ENABLED: "true",
  ELEVENLABS_DUBBING_WEBHOOK_WORKER_ENABLED: "true",
  NEON_STAGING_BRANCH_NAME: "staging",
  NEON_STAGING_DATABASE_NAME: "executive_visuals",
  NEON_CUSTOMER_CREDITS_PER_USD: "100",
  NEON_CUSTOMER_TARGET_MARGIN_BPS: "3000",
  NEON_CUSTOMER_PAYMENT_FEE_BPS: "0",
  NEON_CUSTOMER_SUPPORT_RESERVE_BPS: "0",
  NEON_DATABASE_URL: "postgresql://executive_visuals_api_login:api-password@ep-floral-bird-bew4kq75-pooler.c-9.us-east-2.aws.neon.tech/executive_visuals?sslmode=require",
  NEON_WORKER_DATABASE_URL: "postgresql://executive_visuals_worker_login:worker-password@ep-floral-bird-bew4kq75-pooler.c-9.us-east-2.aws.neon.tech/executive_visuals?sslmode=require",
  NEON_STORAGE_ACCESS_KEY_ID: "api-storage-key-id",
  NEON_STORAGE_SECRET_ACCESS_KEY: "api-storage-secret-key",
  NEON_WORKER_STORAGE_ENDPOINT: "https://br-rapid-cherry-bemy096c.storage.c-9.us-east-2.aws.neon.tech",
  NEON_WORKER_STORAGE_REGION: "us-east-2",
  NEON_WORKER_STORAGE_ACCESS_KEY_ID: "worker-storage-key-id",
  NEON_WORKER_STORAGE_SECRET_ACCESS_KEY: "worker-storage-secret-key",
  NEON_WORKER_STORAGE_BUCKET: "executive-visuals-media",
  NEON_CUSTOMER_CREDITS_PER_USD: "100",
  NEON_CUSTOMER_TARGET_MARGIN_BPS: "3000",
  NEON_CUSTOMER_PAYMENT_FEE_BPS: "0",
  NEON_CUSTOMER_SUPPORT_RESERVE_BPS: "0"
};
const provider = {
  adapters: [{ provider: "fal", model: "staging-test-model" }],
  storage: { async checkReadiness() { return { ready: true }; } },
  authorizeJob: async () => true
};
const audioAdapter = { provider: "elevenlabs", async renewDubbingCompletion() { return true; }, async completeDubbing() { return { status: "completed" }; } };

test("dubbing worker requires an explicit governed adapter factory before any provider setup", async () => {
  let providerCalls = 0;
  await assert.rejects(startNeonStagingWorkerProcess({
    env, processRef: null,
    createProviderAdapters() { providerCalls++; return provider; }
  }), /governed audio-adapter composition/);
  assert.equal(providerCalls, 0);
});

test("dedicated Neon process starts dubbing worker only after its own readiness gate", async () => {
  let received, started = 0, closed = 0;
  const runtime = {
    async checkReadiness() {
      return {
        workerReady: true,
        storage: { ready: true },
        branch: "staging",
        dubbingWebhookWorker: { ready: true }
      };
    },
    async startVideoWorker() { return { started: true }; },
    async startDubbingWebhookWorker() { started++; return { started: true }; },
    async close() { closed++; }
  };
  const processRef = { stdout: { write(value) { this.last = value; } }, stderr: { write() {} }, once() {}, removeListener() {} };
  const result = await startNeonStagingWorkerProcess({
    env, processRef, workerId: "staging-worker",
    createProviderAdapters() { return provider; },
    createDubbingWebhookAudioAdapter: async context => {
      assert.equal(context.workerId, "staging-worker-dubbing");
      assert.equal(context.env.NEON_STAGING_RUNTIME_ENABLED, "true");
      return audioAdapter;
    },
    async createRuntime(args) { received = args; return runtime; }
  });
  assert.equal(typeof received.createDubbingWebhookAudioAdapter, "function");
  assert.equal(received.dubbingWebhookWorkerId, "staging-worker-dubbing");
  assert.equal(started, 1);
  assert.match(processRef.stdout.last, /"dubbingWebhookWorker":"started"/);
  await result.close();
  assert.equal(closed, 1);
});

test("dubbing worker is not started when its inbox readiness is incomplete", async () => {
  let started = 0, closed = 0;
  await assert.rejects(startNeonStagingWorkerProcess({
    env, processRef: null,
    createProviderAdapters() { return provider; },
    createDubbingWebhookAudioAdapter: async () => audioAdapter,
    async createRuntime() {
      return {
        async checkReadiness() {
          return {
            workerReady: true,
            storage: { ready: true },
            branch: "staging",
            dubbingWebhookWorker: { ready: false }
          };
        },
        async startVideoWorker() { return { started: true }; },
        async startDubbingWebhookWorker() { started++; return { started: true }; },
        async close() { closed++; }
      };
    }
  }), /dubbing webhook worker startup blocked/);
  assert.equal(started, 0);
  assert.equal(closed, 1);
});
