import test from "node:test";
import assert from "node:assert/strict";
import { createNeonDubbingWebhookRuntime } from "../neon-dubbing-webhook-runtime.mjs";

const workerId = "dubbing-worker-staging";
const adapter = { provider: "elevenlabs", async renewDubbingCompletion() { return true; }, async completeDubbing() { return { status: "completed", settled: true }; } };
function poolWith({ ready = true } = {}) {
  const calls = [];
  return {
    calls,
    async query(sql) {
      calls.push(sql);
      if (sql.includes("to_regclass") || sql.includes("to_regprocedure")) {
        return { rows: [{
          inbox_ready: ready,
          targets_ready: ready,
          ingest_ready: ready,
          claim_ready: ready,
          finish_ready: ready,
          renew_ready: ready
        }] };
      }
      if (sql.includes("claim_elevenlabs_dubbing_webhook")) return { rows: [] };
      throw new Error("Unexpected query: " + sql);
    }
  };
}

test("Neon dubbing runtime is inert at construction and exposes tenant-scoped durable inbox", async () => {
  const pool = poolWith();
  const runtime = createNeonDubbingWebhookRuntime({
    pool, workerId, audioAdapter: adapter,
    processOptions: { sleep: () => new Promise(() => {}) }
  });
  assert.equal(pool.calls.length, 0);
  assert.equal(typeof runtime.repository.ingest, "function");
  assert.equal(typeof runtime.repository.claim, "function");
  const readiness = await runtime.checkReadiness();
  assert.equal(readiness.backend, "neon-postgres");
  assert.equal(readiness.ready, true);
  assert.equal(readiness.workerId, workerId);
  assert.equal(readiness.process.running, false);
  await runtime.close();
});

test("dubbing runtime refuses to start until every inbox and tenant-target RPC is ready", async () => {
  const runtime = createNeonDubbingWebhookRuntime({
    pool: poolWith({ ready: false }), workerId, audioAdapter: adapter
  });
  await assert.rejects(runtime.start(), error =>
    error.code === "ELEVENLABS_WEBHOOK_RUNTIME_NOT_READY" &&
    error.readiness.checks.ingest === false
  );
  assert.equal(runtime.status().running, false);
  await runtime.close();
});

test("dubbing runtime starts a single worker loop and stops it cleanly", async () => {
  const events = [];
  const runtime = createNeonDubbingWebhookRuntime({
    pool: poolWith(), workerId, audioAdapter: adapter,
    processOptions: { sleep: () => new Promise(() => {}) },
    onEvent: event => events.push(event)
  });
  assert.deepEqual(await runtime.start(), { started: true });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(runtime.status().running, true);
  const stopped = await runtime.stop();
  assert.equal(stopped.stopped, true);
  assert.equal(runtime.status().running, false);
  assert.ok(events.some(event => event.subsystem === "elevenlabs-dubbing-webhooks" && event.type === "video.worker.started"));
  await runtime.close();
});

test("dubbing runtime requires a fully governed ElevenLabs adapter and a bounded worker identity", () => {
  assert.throws(() => createNeonDubbingWebhookRuntime({ pool: poolWith(), workerId, audioAdapter: {} }), /governed ElevenLabs/);
  assert.throws(() => createNeonDubbingWebhookRuntime({ pool: poolWith(), workerId: " ", audioAdapter: adapter }), /worker identity/);
});
