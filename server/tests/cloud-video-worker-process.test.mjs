import test from "node:test";
import assert from "node:assert/strict";
import { createCloudVideoWorkerProcess } from "../cloud-video-worker-process.mjs";

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

test("worker process runs recovery before polling and prevents duplicate starts", async () => {
  const calls = [];
  let releaseSleep;
  const process = createCloudVideoWorkerProcess({
    worker: {
      async recoverExpired(limit) { calls.push(["recover", limit]); return 3; },
      async runCycle() { calls.push(["cycle"]); return { claimed: false }; }
    },
    idlePollMs: 100,
    recoveryIntervalMs: 1000,
    sleep: () => new Promise(resolve => { releaseSleep = resolve; })
  });
  assert.deepEqual(process.start(), { started: true });
  assert.deepEqual(process.start(), { started: false, reason: "already_running" });
  await tick();
  assert.deepEqual(calls.slice(0, 2), [["recover", 100], ["cycle"]]);
  assert.equal(process.status().running, true);
  assert.equal(process.status().recovered, 3);
  assert.equal(process.status().cycles, 1);
  assert.equal(process.status().lastRecoveryAt !== null, true);
  assert.equal(process.status().lastCycleAt !== null, true);
  const stopping = process.stop();
  await stopping;
  assert.equal(process.status().running, false);
  assert.equal(calls.filter(x => x[0] === "cycle").length, 1);
  releaseSleep?.();
});

test("worker process drains an in-flight cycle before graceful stop completes", async () => {
  let finishCycle;
  let cycles = 0;
  const process = createCloudVideoWorkerProcess({
    worker: {
      async recoverExpired() { return 0; },
      async runCycle() {
        cycles += 1;
        return new Promise(resolve => { finishCycle = resolve; });
      }
    },
    sleep: async () => {},
    recoveryIntervalMs: 1000
  });
  process.start();
  await tick();
  const stopping = process.stop();
  let stopped = false;
  stopping.then(() => { stopped = true; });
  await tick();
  assert.equal(stopped, false);
  finishCycle({ claimed: true, finished: true });
  const result = await stopping;
  assert.equal(result.stopped, true);
  assert.equal(cycles, 1);
});

test("worker process backs off after a cycle error and sanitizes event codes", async () => {
  const waits = [];
  const events = [];
  let attempts = 0;
  let wake;
  const process = createCloudVideoWorkerProcess({
    worker: {
      async recoverExpired() { return 0; },
      async runCycle() { attempts += 1; throw Object.assign(new Error("secret details"), { code: "PROVIDER_TIMEOUT" }); }
    },
    initialErrorBackoffMs: 10,
    maxErrorBackoffMs: 20,
    recoveryIntervalMs: 1000,
    sleep: ms => { waits.push(ms); return new Promise(resolve => { wake = resolve; }); },
    onEvent: event => events.push(event)
  });
  process.start();
  await tick();
  assert.equal(attempts, 1);
  assert.deepEqual(waits, [10]);
  assert.equal(events.find(event => event.type === "video.worker.cycle_failed").code, "PROVIDER_TIMEOUT");
  assert.equal(process.status().lastErrorCode, "PROVIDER_TIMEOUT");
  assert.equal(process.status().failures, 1);
  assert.equal(JSON.stringify(events).includes("secret details"), false);
  const stopping = process.stop();
  await stopping;
});

test("worker process rejects unsafe polling and recovery bounds", () => {
  const worker = { async runCycle() {}, async recoverExpired() {} };
  assert.throws(() => createCloudVideoWorkerProcess({ worker, idlePollMs: 0 }), /idlePollMs/);
  assert.doesNotThrow(() => createCloudVideoWorkerProcess({ worker, recoveryLimit: 100 }));
  assert.throws(() => createCloudVideoWorkerProcess({ worker, recoveryLimit: 101 }), /recoveryLimit/);
  assert.throws(() => createCloudVideoWorkerProcess({ worker, maxErrorBackoffMs: 5 }), /maxErrorBackoffMs/);
});

test("worker process namespaces lifecycle events for workflow, translation and webhook workers", async () => {
  for (const eventPrefix of ["workflow.worker", "workflow.translation.worker", "workflow.dubbing-webhook.worker"]) {
    const events = [];
    const process = createCloudVideoWorkerProcess({
      worker: {
        async recoverExpired() { return 2; },
        async runCycle() { return { claimed: false, finished: false, status: "idle" }; }
      },
      eventPrefix,
      recoveryIntervalMs: 1000,
      sleep: () => new Promise(() => {}),
      onEvent: event => events.push(event)
    });
    process.start();
    await tick();
    assert.ok(events.some(event => event.type === eventPrefix + ".started"));
    assert.ok(events.some(event => event.type === eventPrefix + ".recovery_completed"));
    assert.ok(events.some(event => event.type === eventPrefix + ".cycle_completed"));
    assert.equal(events.some(event => event.type.startsWith("video.worker.")), false);
    await process.stop();
  }
});
test("worker process rejects malformed event namespaces", () => {
  const worker = { async runCycle() {}, async recoverExpired() {} };
  for (const eventPrefix of ["", "Workflow.worker", "workflow worker", "workflow/worker", "../worker", "a".repeat(81)]) {
    assert.throws(() => createCloudVideoWorkerProcess({ worker, eventPrefix }), /eventPrefix/);
  }
});

test("worker status exposes a bounded lifecycle snapshot and emits start before recovery", async () => {
  const events = [];
  let clock = Date.parse("2026-12-08T18:00:00.000Z");
  const process = createCloudVideoWorkerProcess({
    worker: {
      async recoverExpired() { return 1; },
      async runCycle() { return { claimed: false, finished: false, status: "idle" }; }
    },
    eventPrefix: "workflow.worker",
    recoveryIntervalMs: 5000,
    sleep: () => new Promise(() => {}),
    now: () => clock++,
    onEvent: event => events.push(event)
  });
  process.start();
  await tick();
  const running = process.status();
  assert.equal(running.eventPrefix, "workflow.worker");
  assert.equal(running.startedAt, "2026-12-08T18:00:00.000Z");
  assert.equal(running.stoppedAt, null);
  assert.equal(running.lastEventType, "workflow.worker.cycle_completed");
  assert.equal(running.lastEventAt !== null, true);
  assert.equal(running.nextRecoveryAt !== null, true);
  assert.equal(events[0].type, "workflow.worker.started");
  assert.equal(events[1].type, "workflow.worker.recovery_completed");
  assert.equal(events[2].type, "workflow.worker.cycle_completed");
  const stopped = await process.stop();
  assert.equal(stopped.stopped, true);
  const final = process.status();
  assert.equal(final.running, false);
  assert.equal(final.stoppedAt !== null, true);
  assert.equal(final.lastEventType, "workflow.worker.stopped");
  assert.equal(final.nextRecoveryAt, null);
});

test("worker status returns a snapshot that cannot mutate internal lifecycle state", async () => {
  const process = createCloudVideoWorkerProcess({
    worker: {
      async recoverExpired() { return 0; },
      async runCycle() { return { claimed: false, finished: false }; }
    },
    eventPrefix: "workflow.worker",
    sleep: () => new Promise(() => {})
  });
  process.start();
  await tick();
  const snapshot = process.status();
  assert.throws(() => { snapshot.cycles = 999; }, TypeError);
  assert.throws(() => { snapshot.eventPrefix = "video.worker"; }, TypeError);
  const current = process.status();
  assert.notEqual(current.cycles, 999);
  assert.equal(current.eventPrefix, "workflow.worker");
  await process.stop();
});
