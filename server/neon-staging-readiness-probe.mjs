import { createNeonStagingRuntime } from "./neon-staging-runtime.mjs";

/**
 * Optional API-process probe for the isolated Neon staging persistence stack.
 * It verifies PostgreSQL, queue, financial RPCs, Batch 178 repositories and
 * private object storage without enabling customer generation or worker jobs.
 */
export async function createNeonStagingReadinessProbe({
  env = process.env,
  createRuntime = createNeonStagingRuntime
} = {}) {
  if (env.NEON_STAGING_RUNTIME_PROBE_ENABLED !== "true") {
    return Object.freeze({
      enabled: false,
      ready: false,
      reason: "NEON_STAGING_RUNTIME_PROBE_DISABLED",
      close: async () => {}
    });
  }
  if (env.NEON_STAGING_APPLICATION_DISPATCH_ENABLED === "true") {
    return Object.freeze({
      enabled: false,
      ready: false,
      reason: "APPLICATION_DISPATCH_OWNS_NEON_RUNTIME",
      close: async () => {}
    });
  }
  if (env.NEON_STAGING_RUNTIME_ENABLED !== "true") {
    throw new Error("Neon staging readiness probe requires NEON_STAGING_RUNTIME_ENABLED=true.");
  }

  let runtime = null;
  let initializationError = null;
  try {
    runtime = await createRuntime({
      env,
      includeStorage: true,
      enableVideoApprovals: false,
      enableBatch178Persistence: true
    });
  } catch (error) {
    initializationError = error;
  }
  let closed = false;
  async function checkReadiness() {
    if (closed) throw new Error("Neon staging readiness probe is closed.");
    if (initializationError) {
      return Object.freeze({
        enabled: true,
        ready: false,
        errorCode: initializationError?.code || "NEON_STAGING_RUNTIME_INITIALIZATION_FAILED"
      });
    }
    const result = await runtime.checkReadiness();
    const checks = Object.freeze({
      queue: result.queue?.ready === true,
      financials: result.financials?.ready === true,
      videoEnqueue: result.videoEnqueue?.ready === true,
      batch178Persistence: result.batch178Persistence?.ready === true,
      privateStorage: result.storage?.ready === true
    });
    const ready = Object.values(checks).every(Boolean);
    return Object.freeze({
      enabled: true,
      ready,
      backend: result.backend,
      branch: result.branch,
      projectId: result.projectId,
      branchId: result.branchId,
      endpointId: result.endpointId,
      databaseName: result.databaseName,
      checks
    });
  }
  return Object.freeze({
    enabled: true,
    checkReadiness,
    async close() {
      if (closed) return;
      closed = true;
      if (runtime) await runtime.close();
    }
  });
}
