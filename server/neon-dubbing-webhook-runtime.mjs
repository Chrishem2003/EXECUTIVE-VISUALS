import { createNeonDubbingWebhookRepository } from "./neon-postgres-dubbing-webhooks.mjs";
import { createElevenLabsDubbingWebhookWorker } from "./elevenlabs-dubbing-webhook-worker.mjs";
import { createCloudVideoWorkerProcess } from "./cloud-video-worker-process.mjs";

/**
 * Dedicated, opt-in process for the signed ElevenLabs webhook inbox.
 * The audio adapter is supplied by the staging composition so its reservation,
 * consent, private-ingestion and settlement dependencies remain server-owned.
 */
export function createNeonDubbingWebhookRuntime({
  pool,
  workerId,
  audioAdapter,
  leaseSeconds = 90,
  heartbeatIntervalMs = 15000,
  processOptions = {},
  onEvent = () => {}
} = {}) {
  if (!pool || typeof pool.query !== "function") {
    throw new Error("Neon dubbing webhook runtime requires the isolated staging PostgreSQL pool.");
  }
  if (typeof workerId !== "string" || !workerId.trim() || workerId.length > 128) {
    throw new Error("Neon dubbing webhook runtime requires a bounded worker identity.");
  }
  if (audioAdapter?.provider !== "elevenlabs" || typeof audioAdapter.completeDubbing !== "function") {
    throw new Error("Neon dubbing webhook runtime requires the fully governed ElevenLabs audio adapter.");
  }
  const repository = createNeonDubbingWebhookRepository({ pool });
  const worker = createElevenLabsDubbingWebhookWorker({
    workerId,
    repository,
    audioAdapter,
    leaseSeconds,
    heartbeatIntervalMs
  });
  const process = createCloudVideoWorkerProcess({
    worker,
    idlePollMs: processOptions.idlePollMs ?? 2000,
    activePollMs: processOptions.activePollMs ?? 250,
    recoveryIntervalMs: processOptions.recoveryIntervalMs ?? 60000,
    recoveryLimit: processOptions.recoveryLimit ?? 100,
    initialErrorBackoffMs: processOptions.initialErrorBackoffMs ?? 1000,
    maxErrorBackoffMs: processOptions.maxErrorBackoffMs ?? 30000,
    ...(typeof processOptions.sleep === "function" ? { sleep: processOptions.sleep } : {}),
    ...(typeof processOptions.now === "function" ? { now: processOptions.now } : {}),
    onEvent: event => {
      try { onEvent(Object.freeze({ ...event, workerId, subsystem: "elevenlabs-dubbing-webhooks" })); } catch {}
    }
  });

  let closed = false;
  async function checkReadiness() {
    if (closed) throw new Error("Neon dubbing webhook runtime is closed.");
    const status = await repository.checkReadiness();
    return Object.freeze({
      backend: "neon-postgres",
      configured: true,
      workerId,
      ready: status.ready === true,
      checks: status.checks,
      process: process.status()
    });
  }

  return Object.freeze({
    workerId,
    repository,
    worker,
    checkReadiness,
    async start() {
      if (closed) throw new Error("Neon dubbing webhook runtime is closed.");
      const readiness = await checkReadiness();
      if (readiness.ready !== true) {
        throw Object.assign(new Error("Dubbing webhook worker cannot start until its Neon inbox, tenant targets and RPC functions pass readiness."), {
          code: "ELEVENLABS_WEBHOOK_RUNTIME_NOT_READY",
          readiness
        });
      }
      return process.start();
    },
    stop: () => process.stop(),
    status: () => process.status(),
    async close() {
      if (closed) return Object.freeze({ closed: true });
      closed = true;
      await process.stop();
      return Object.freeze({ closed: true });
    }
  });
}
