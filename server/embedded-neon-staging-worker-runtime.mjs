import { startNeonStagingWorkerProcess } from "./neon-staging-worker-process.mjs";

/**
 * Optional same-container Neon worker for isolated staging evaluation on a
 * free web-service host. It is disabled by default and never enables the
 * application dispatch release gate by itself.
 */
export async function startEmbeddedNeonStagingWorker({
  env = process.env,
  start = startNeonStagingWorkerProcess
} = {}) {
  if (env.NEON_STAGING_WORKER_IN_PROCESS_ENABLED !== "true") return null;
  if (
    env.NEON_STAGING_RUNTIME_ENABLED !== "true" ||
    env.NEON_STAGING_APPLICATION_DISPATCH_ENABLED !== "true" ||
    env.NEON_STAGING_WORKER_PROCESS_ENABLED !== "true"
  ) {
    throw new Error(
      "Embedded Neon staging execution requires NEON_STAGING_RUNTIME_ENABLED=true, NEON_STAGING_APPLICATION_DISPATCH_ENABLED=true and NEON_STAGING_WORKER_PROCESS_ENABLED=true."
    );
  }
  if (typeof start !== "function") {
    throw new TypeError("Embedded Neon staging worker starter must be a function.");
  }

  // The API process owns shutdown. Do not register a second set of process
  // signal handlers in the embedded worker.
  const worker = await start({ env, processRef: null });
  if (!worker || typeof worker.close !== "function" || typeof worker.workerId !== "string") {
    throw new Error("Embedded Neon staging worker did not return a closable worker runtime.");
  }

  return Object.freeze({
    active: true,
    workerId: worker.workerId,
    readiness: worker.readiness ?? null,
    async stop() {
      await worker.close();
    }
  });
}
