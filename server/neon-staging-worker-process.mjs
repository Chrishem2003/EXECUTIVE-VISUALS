import {resolveNeonStagingIdentity} from "./neon-staging-identity.mjs";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createNeonStagingRuntime } from "./neon-staging-runtime.mjs";
import { createNeonCustomerCreditQuotePolicy } from "./neon-customer-credit-policy.mjs";
import { createNeonStagingProviderAdapters } from "./neon-staging-provider-adapters.mjs";
import { createNeonAleph2TransformationDependencies } from "./neon-aleph2-transformation-dependencies.mjs";

function boundedInteger(value, fallback, min, max, label) {
  const parsed = value === undefined || value === "" ? fallback : Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(label + " must be an integer between " + min + " and " + max + ".");
  }
  return parsed;
}

/**
 * Dedicated Render background-worker entrypoint for isolated Neon staging.
 * It never creates resources or applies migrations. The selected Neon branch,
 * private bucket, credentials, provider and remote-execution gates must
 * already exist and pass readiness before the worker loop starts.
 */
export async function startNeonStagingWorkerProcess({
  env = process.env,
  fetchImpl = globalThis.fetch,
  Pool,
  processRef = process,
  workerId = "neon-staging-" + randomUUID(),
  createProviderAdapters = createNeonStagingProviderAdapters,
  createRuntime = createNeonStagingRuntime
} = {}) {
  if (env.NEON_STAGING_WORKER_PROCESS_ENABLED !== "true") {
    throw new Error("Neon staging background worker is disabled; set NEON_STAGING_WORKER_PROCESS_ENABLED=true only on the isolated staging worker service.");
  }
  if (env.NEON_STAGING_RUNTIME_ENABLED !== "true") {
    throw new Error("Neon staging worker requires the explicitly enabled staging runtime.");
  }
  const workerEnv = Object.freeze({
    ...env,
    NEON_DATABASE_URL: env.NEON_WORKER_DATABASE_URL,
    NEON_STORAGE_ENDPOINT: env.NEON_WORKER_STORAGE_ENDPOINT,
    NEON_STORAGE_REGION: env.NEON_WORKER_STORAGE_REGION,
    NEON_STORAGE_ACCESS_KEY_ID: env.NEON_WORKER_STORAGE_ACCESS_KEY_ID,
    NEON_STORAGE_SECRET_ACCESS_KEY: env.NEON_WORKER_STORAGE_SECRET_ACCESS_KEY,
    NEON_STORAGE_BUCKET: env.NEON_WORKER_STORAGE_BUCKET
  });
  resolveNeonStagingIdentity({env:workerEnv,requireEndpointBinding:true,expectedRole:"executive_visuals_worker_login"});

  const provider = createProviderAdapters({ env: workerEnv, fetchImpl });
  if (!provider || !Array.isArray(provider.adapters) || (provider.adapters.length < 1 && !provider.transformation) ||
      !provider.storage || typeof provider.authorizeJob !== "function") {
    throw new Error("Neon staging provider registry returned an incomplete adapter, storage or authorization contract.");
  }
  let runtime = null;
  let closed = false;
  let shutdownPromise = null;
  const listeners = [];
  try {
    runtime = await createRuntime({
      env: workerEnv, Pool, storage: provider.storage, includeStorage: true,
      quoteCustomerCredits: createNeonCustomerCreditQuotePolicy({ env: workerEnv }),
      workerAdapters: provider.adapters,
      workerAuthorizeJob: provider.authorizeJob,
      workerId,
      workerProcessOptions: {
        idlePollMs: boundedInteger(env.NEON_WORKER_IDLE_POLL_MS, 1500, 10, 60000, "NEON_WORKER_IDLE_POLL_MS"),
        activePollMs: boundedInteger(env.NEON_WORKER_ACTIVE_POLL_MS, 100, 10, 10000, "NEON_WORKER_ACTIVE_POLL_MS"),
        recoveryIntervalMs: boundedInteger(env.NEON_WORKER_RECOVERY_INTERVAL_MS, 60000, 1000, 86400000, "NEON_WORKER_RECOVERY_INTERVAL_MS"),
        recoveryLimit: boundedInteger(env.NEON_WORKER_RECOVERY_LIMIT, 100, 1, 1000, "NEON_WORKER_RECOVERY_LIMIT")
      },
      transformationProvider: provider,
      createTransformationDependencies: provider.transformation
        ? args => createNeonAleph2TransformationDependencies({ ...args, provider, env: workerEnv, fetchImpl })
        : null,
      transformationWorkerId: workerId + "-transformation",
      transformationWorkerProcessOptions: {
        idlePollMs: boundedInteger(env.NEON_TRANSFORMATION_WORKER_IDLE_POLL_MS, 1500, 10, 60000, "NEON_TRANSFORMATION_WORKER_IDLE_POLL_MS"),
        activePollMs: boundedInteger(env.NEON_TRANSFORMATION_WORKER_ACTIVE_POLL_MS, 100, 10, 10000, "NEON_TRANSFORMATION_WORKER_ACTIVE_POLL_MS"),
        recoveryIntervalMs: boundedInteger(env.NEON_TRANSFORMATION_WORKER_RECOVERY_INTERVAL_MS, 60000, 1000, 86400000, "NEON_TRANSFORMATION_WORKER_RECOVERY_INTERVAL_MS"),
        recoveryLimit: boundedInteger(env.NEON_TRANSFORMATION_WORKER_RECOVERY_LIMIT, 100, 1, 1000, "NEON_TRANSFORMATION_WORKER_RECOVERY_LIMIT")
      }
    });
    const readiness = await runtime.checkReadiness();
    const videoWorkerEnabled = provider.adapters.length > 0;
    const transformationWorkerEnabled = workerEnv.NEON_VIDEO_TRANSFORMATION_WORKER_ENABLED === "true";
    if (readiness?.storage?.ready !== true ||
        (videoWorkerEnabled && readiness?.workerReady !== true) ||
        (transformationWorkerEnabled && readiness?.transformationWorkerReady !== true)) {
      throw new Error("Neon staging worker startup blocked: enabled worker, PostgreSQL, financial ledger, queue and private storage readiness must all pass.");
    }
    const started = videoWorkerEnabled ? await runtime.startVideoWorker() : null;
    if (videoWorkerEnabled && started?.started !== true && started?.reason !== "already_running") {
      throw new Error("Neon staging video worker process did not confirm startup.");
    }
    const transformationStarted = transformationWorkerEnabled ? await runtime.startTransformationWorker() : null;
    if (transformationWorkerEnabled && transformationStarted?.started !== true && transformationStarted?.reason !== "already_running") {
      throw new Error("Neon staging transformation worker process did not confirm startup.");
    }

    const close = () => {
      if (shutdownPromise) return shutdownPromise;
      closed = true;
      shutdownPromise = (async () => {
        for (const [event, handler] of listeners) processRef?.removeListener?.(event, handler);
        await runtime.close();
      })();
      return shutdownPromise;
    };
    if (processRef?.once) {
      for (const event of ["SIGINT", "SIGTERM"]) {
        const handler = () => {
          close().catch(error => {
            processRef.stderr?.write?.("Neon staging worker shutdown failed: " + String(error?.message || error) + "\n");
            processRef.exitCode = 1;
          });
        };
        listeners.push([event, handler]);
        processRef.once(event, handler);
      }
    }
    processRef?.stdout?.write?.("Neon staging worker started: " + JSON.stringify({
      workerId, branch: readiness.branch, adapters: provider.adapters.map(adapter => adapter.provider + ":" + adapter.model), transformationWorker: transformationStarted ? "started" : "disabled"
    }) + "\n");
    return Object.freeze({ runtime, readiness, workerId, close, isClosed: () => closed });
  } catch (error) {
    if (runtime && typeof runtime.close === "function") {
      try { await runtime.close(); } catch {}
    }
    throw error;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startNeonStagingWorkerProcess().catch(error => {
    process.stderr.write("Neon staging worker failed to start: " + String(error?.message || error) + "\n");
    process.exitCode = 1;
  });
}
