import test from "node:test";
import assert from "node:assert/strict";
import { startEmbeddedNeonStagingWorker } from "../embedded-neon-staging-worker-runtime.mjs";

const enabled = {
  NEON_STAGING_WORKER_IN_PROCESS_ENABLED: "true",
  NEON_STAGING_RUNTIME_ENABLED: "true",
  NEON_STAGING_APPLICATION_DISPATCH_ENABLED: "true",
  NEON_STAGING_WORKER_PROCESS_ENABLED: "true"
};

test("embedded Neon worker remains disabled by default", async () => {
  let called = false;
  const result = await startEmbeddedNeonStagingWorker({
    env: {},
    start: async () => { called = true; }
  });
  assert.equal(result, null);
  assert.equal(called, false);
});

test("embedded Neon worker requires all explicit staging gates", async () => {
  await assert.rejects(
    startEmbeddedNeonStagingWorker({
      env: { ...enabled, NEON_STAGING_WORKER_PROCESS_ENABLED: "false" },
      start: async () => ({ close() {}, workerId: "test" })
    }),
    /NEON_STAGING_WORKER_PROCESS_ENABLED=true/
  );
  await assert.rejects(
    startEmbeddedNeonStagingWorker({
      env: { ...enabled, NEON_STAGING_RUNTIME_ENABLED: "false" },
      start: async () => ({ close() {}, workerId: "test" })
    }),
    /NEON_STAGING_RUNTIME_ENABLED=true/
  );
});

test("starts with the existing worker process and leaves signal handling to the API host", async () => {
  let args, closes = 0;
  const worker = await startEmbeddedNeonStagingWorker({
    env: enabled,
    start: async input => {
      args = input;
      return {
        workerId: "neon-staging-test",
        readiness: { workerReady: true, storage: { ready: true } },
        async close() { closes++; }
      };
    }
  });
  assert.equal(args.env, enabled);
  assert.equal(args.processRef, null);
  assert.equal(worker.active, true);
  assert.equal(worker.workerId, "neon-staging-test");
  assert.deepEqual(worker.readiness, { workerReady: true, storage: { ready: true } });
  await worker.stop();
  assert.equal(closes, 1);
});

test("propagates startup failures and rejects invalid worker handles", async () => {
  await assert.rejects(
    startEmbeddedNeonStagingWorker({ env: enabled, start: async () => { throw new Error("storage not ready"); } }),
    /storage not ready/
  );
  await assert.rejects(
    startEmbeddedNeonStagingWorker({ env: enabled, start: async () => ({ workerId: "missing-close" }) }),
    /closable worker runtime/
  );
});

test("does not release application dispatch as a side effect of worker startup", async () => {
  const worker = await startEmbeddedNeonStagingWorker({
    env: enabled,
    start: async () => ({ workerId: "neon-staging-test", async close() {} })
  });
  assert.equal(enabled.NEON_STAGING_WORKER_RELEASE_READY, undefined);
  assert.equal(worker.active, true);
  await worker.stop();
});
