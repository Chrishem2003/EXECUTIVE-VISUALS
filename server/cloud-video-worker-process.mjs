/**
 * Long-lived, single-flight process loop for a durable video worker.
 *
 * The web request process should not own this loop by default. A dedicated
 * worker process may opt in after staging database, storage, provider and
 * authorization gates have been independently verified.
 */
export function createCloudVideoWorkerProcess({
  worker,
  idlePollMs = 1500,
  activePollMs = 100,
  recoveryIntervalMs = 60_000,
  recoveryLimit = 100,
  initialErrorBackoffMs = 1000,
  maxErrorBackoffMs = 30_000,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  now = () => Date.now(),
  onEvent = () => {},
  eventPrefix = "video.worker"
} = {}) {
  if (!worker || typeof worker.runCycle !== "function" || typeof worker.recoverExpired !== "function") {
    throw new Error("Video worker process requires runCycle and recoverExpired operations.");
  }
  for (const [name, value, min, max] of [
    ["idlePollMs", idlePollMs, 10, 60_000],
    ["activePollMs", activePollMs, 10, 10_000],
    ["recoveryIntervalMs", recoveryIntervalMs, 1000, 86_400_000],
    ["recoveryLimit", recoveryLimit, 1, 1000],
    ["initialErrorBackoffMs", initialErrorBackoffMs, 10, 60_000],
    ["maxErrorBackoffMs", maxErrorBackoffMs, initialErrorBackoffMs, 300_000]
  ]) {
    if (!Number.isInteger(value) || value < min || value > max) {
      throw new Error("Video worker process " + name + " is outside its supported bounds.");
    }
  }
  if (typeof eventPrefix !== "string" || eventPrefix.length > 80 || !/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*(?:\.worker)?$/.test(eventPrefix)) {
    throw new Error("Video worker process eventPrefix must be a bounded lowercase event namespace.");
  }
  if (typeof sleep !== "function" || typeof now !== "function" || typeof onEvent !== "function") {
    throw new Error("Video worker process clock, sleep and event handlers must be functions.");
  }

  let running = false;
  let loopPromise = null;
  let stopRequested = false;
  let wakeSleep = null;
  let cycles = 0;
  let failures = 0;
  let nextRecoveryAt = 0;
  let recovered = 0;
  let claimed = 0;
  let finished = 0;
  let lastCycleAt = null;
  let lastRecoveryAt = null;
  let lastErrorCode = null;
  let startedAt = null;
  let stoppedAt = null;
  let lastEventAt = null;
  let lastEventType = null;

  function emit(event, details = {}) {
    const at = new Date(now()).toISOString();
    const type = eventPrefix + "." + event;
    lastEventAt = at;
    lastEventType = type;
    try { onEvent(Object.freeze({ ...details, type, at })); } catch {}
  }

  async function wait(ms) {
    if (!running || ms <= 0) return;
    await new Promise(resolve => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        wakeSleep = null;
        resolve();
      };
      wakeSleep = finish;
      Promise.resolve().then(() => sleep(ms)).then(finish, finish);
    });
  }

  async function run() {
    let backoff = initialErrorBackoffMs;
    while (running) {
      if (now() >= nextRecoveryAt) {
        try {
          const recoveredCount = await worker.recoverExpired(recoveryLimit);
          recovered += Number.isSafeInteger(recoveredCount) && recoveredCount > 0 ? recoveredCount : 0;
          lastRecoveryAt = new Date(now()).toISOString();
          lastErrorCode = null;
          nextRecoveryAt = now() + recoveryIntervalMs;
          emit("recovery_completed", { recovered: Number(recoveredCount) || 0 });
        } catch (error) {
          failures += 1;
          lastErrorCode = typeof error?.code === "string" ? error.code.slice(0, 80) : "WORKER_RECOVERY_FAILED";
          emit("recovery_failed", { code: lastErrorCode, failures });
          nextRecoveryAt = now() + Math.min(backoff, recoveryIntervalMs);
          await wait(backoff);
          backoff = Math.min(backoff * 2, maxErrorBackoffMs);
          continue;
        }
      }
      if (!running) break;
      try {
        const result = await worker.runCycle();
        cycles += 1;
        lastCycleAt = new Date(now()).toISOString();
        if (result?.claimed === true) claimed += 1;
        if (result?.finished === true) finished += 1;
        failures = 0;
        lastErrorCode = null;
        backoff = initialErrorBackoffMs;
        emit("cycle_completed", {
          claimed: result?.claimed === true,
          finished: result?.finished === true,
          status: typeof result?.status === "string" ? result.status : null
        });
        await wait(result?.claimed === true ? activePollMs : idlePollMs);
      } catch (error) {
        failures += 1;
        lastErrorCode = typeof error?.code === "string" ? error.code.slice(0, 80) : "WORKER_CYCLE_FAILED";
        emit("cycle_failed", { code: lastErrorCode, failures });
        await wait(backoff);
        backoff = Math.min(backoff * 2, maxErrorBackoffMs);
      }
    }
  }

  function start() {
    if (running) return Object.freeze({ started: false, reason: "already_running" });
    running = true;
    stopRequested = false;
    nextRecoveryAt = 0;
    startedAt = new Date(now()).toISOString();
    stoppedAt = null;
    emit("started");
    loopPromise = run().finally(() => { running = false; loopPromise = null; });
    return Object.freeze({ started: true });
  }

  async function stop() {
    if (!running && !loopPromise) return Object.freeze({ stopped: true, cycles, failures });
    stopRequested = true;
    running = false;
    if (wakeSleep) wakeSleep();
    const active = loopPromise;
    if (active) await active;
    nextRecoveryAt = 0;
    stoppedAt = new Date(now()).toISOString();
    emit("stopped", { cycles, failures, stopRequested });
    return Object.freeze({ stopped: true, cycles, failures });
  }

  return Object.freeze({
    start,
    stop,
    status: () => Object.freeze({
      running, cycles, claimed, finished, recovered, failures, stopRequested,
      eventPrefix, startedAt, stoppedAt, lastEventAt, lastEventType,
      nextRecoveryAt: nextRecoveryAt > 0 ? new Date(nextRecoveryAt).toISOString() : null,
      lastCycleAt, lastRecoveryAt, lastErrorCode
    })
  });
}
