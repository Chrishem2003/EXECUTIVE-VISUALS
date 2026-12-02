import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createNeonStagingRuntime } from "./neon-staging-runtime.mjs";
import { createNeonWorkflowNodeExecutor } from "./neon-workflow-node-executor.mjs";
import { resolveNeonStagingIdentity } from "./neon-staging-identity.mjs";
import { createNeonCustomerCreditQuotePolicy } from "./neon-customer-credit-policy.mjs";
import { createNeonStagingProviderAdapters } from "./neon-staging-provider-adapters.mjs";

function boundedInteger(value, fallback, min, max, label) {
  const parsed = value === undefined || value === "" ? fallback : Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(label + " must be an integer between " + min + " and " + max + ".");
  }
  return parsed;
}

function safeErrorCode(error, fallback) {
  const code = error && typeof error.code === "string" ? error.code : "";
  return /^[A-Z0-9_]{1,100}$/.test(code) ? code : fallback;
}

function safeEvidenceCleanupEvent(event) {
  const record = { component: "neon.operator_evidence_cleanup" };
  if (typeof event?.type === "string" && /^[a-z0-9._-]{1,100}$/i.test(event.type)) record.type = event.type;
  if (typeof event?.status === "string" && /^[a-z0-9_-]{1,40}$/i.test(event.status)) record.status = event.status;
  if (typeof event?.code === "string" && /^[A-Z0-9_]{1,100}$/.test(event.code)) record.code = event.code;
  for (const key of ["claimed", "finished"]) if (typeof event?.[key] === "boolean") record[key] = event[key];
  if (Number.isSafeInteger(event?.failures) && event.failures >= 0) record.failures = event.failures;
  return Object.freeze(record);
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
  createTransformationDependencies = async ({ provider }) => provider?.transformationDependencies || null,
  createWorkflowNodeExecutor = async context => createNeonWorkflowNodeExecutor({ assets: context.workflowAssets, storage: context.storage }),
  createDubbingWebhookAudioAdapter = null,
  createRuntime = createNeonStagingRuntime
} = {}) {
  if (env.NEON_STAGING_WORKER_PROCESS_ENABLED !== "true") {
    throw new Error("Neon staging background worker is disabled; set NEON_STAGING_WORKER_PROCESS_ENABLED=true only on the isolated staging worker service.");
  }
  if (env.NEON_STAGING_RUNTIME_ENABLED !== "true") {
    throw new Error("Neon staging worker requires the explicitly enabled staging runtime.");
  }
  if (env.ELEVENLABS_DUBBING_WEBHOOK_WORKER_ENABLED === "true" && typeof createDubbingWebhookAudioAdapter !== "function") {
    throw new Error("ElevenLabs dubbing webhook worker requires a governed audio-adapter composition; it will not claim inbox events without one.");
  }

  const workerCredentials = {
    databaseUrl: String(env.NEON_WORKER_DATABASE_URL || "").trim(),
    storageEndpoint: String(env.NEON_WORKER_STORAGE_ENDPOINT || "").trim(),
    storageRegion: String(env.NEON_WORKER_STORAGE_REGION || "").trim(),
    storageAccessKeyId: String(env.NEON_WORKER_STORAGE_ACCESS_KEY_ID || "").trim(),
    storageSecretAccessKey: String(env.NEON_WORKER_STORAGE_SECRET_ACCESS_KEY || ""),
    storageBucket: String(env.NEON_WORKER_STORAGE_BUCKET || "").trim()
  };
  const missingWorkerCredentials = [
    ["NEON_WORKER_DATABASE_URL", workerCredentials.databaseUrl],
    ["NEON_WORKER_STORAGE_ENDPOINT", workerCredentials.storageEndpoint],
    ["NEON_WORKER_STORAGE_REGION", workerCredentials.storageRegion],
    ["NEON_WORKER_STORAGE_ACCESS_KEY_ID", workerCredentials.storageAccessKeyId],
    ["NEON_WORKER_STORAGE_SECRET_ACCESS_KEY", workerCredentials.storageSecretAccessKey],
    ["NEON_WORKER_STORAGE_BUCKET", workerCredentials.storageBucket]
  ].filter(([, value]) => !value).map(([key]) => key);
  if (missingWorkerCredentials.length) {
    throw new Error("Neon staging worker requires its own database and private-storage credentials: " + missingWorkerCredentials.join(", ") + ".");
  }
  if (workerCredentials.databaseUrl === String(env.NEON_DATABASE_URL || "").trim()) {
    throw new Error("Neon staging worker database credentials must be separate from the API database credentials.");
  }
  if (workerCredentials.storageAccessKeyId === String(env.NEON_STORAGE_ACCESS_KEY_ID || "").trim() ||
      workerCredentials.storageSecretAccessKey === String(env.NEON_STORAGE_SECRET_ACCESS_KEY || "")) {
    throw new Error("Neon staging worker storage credentials must be separate from the API storage credentials.");
  }
  if (workerCredentials.storageBucket !== "executive-visuals-media") {
    throw new Error("Neon staging worker must use the canonical private executive-visuals-media bucket.");
  }
  let workerDatabase;
  try { workerDatabase = new URL(workerCredentials.databaseUrl); }
  catch { throw new Error("NEON_WORKER_DATABASE_URL must be a valid pooled PostgreSQL URL."); }
  if (workerDatabase.protocol !== "postgres:" && workerDatabase.protocol !== "postgresql:" ||
      decodeURIComponent(workerDatabase.username) !== "executive_visuals_worker_login" ||
      !workerDatabase.hostname.includes("-pooler.") ||
      decodeURIComponent(workerDatabase.pathname.replace(/^\//, "")) !== String(env.NEON_STAGING_DATABASE_NAME || "executive_visuals")) {
    throw new Error("NEON_WORKER_DATABASE_URL must use the dedicated executive_visuals_worker_login role on the approved pooled staging database.");
  }

  const workerEnv = Object.freeze({
    ...env,
    NEON_DATABASE_URL: workerCredentials.databaseUrl,
    NEON_STORAGE_ENDPOINT: workerCredentials.storageEndpoint,
    NEON_STORAGE_REGION: workerCredentials.storageRegion,
    NEON_STORAGE_ACCESS_KEY_ID: workerCredentials.storageAccessKeyId,
    NEON_STORAGE_SECRET_ACCESS_KEY: workerCredentials.storageSecretAccessKey,
    NEON_STORAGE_BUCKET: workerCredentials.storageBucket
  });
  resolveNeonStagingIdentity({ env: workerEnv, requireEndpointBinding: true, expectedRole: "executive_visuals_worker_login" });

  const provider = createProviderAdapters({ env: workerEnv, fetchImpl });
  if (!provider || !Array.isArray(provider.adapters) || provider.adapters.length < 1 ||
      !provider.storage || typeof provider.authorizeJob !== "function") {
    throw new Error("Neon staging provider registry returned an incomplete adapter, storage or authorization contract.");
  }
  let runtime = null;
  let closed = false;
  let shutdownPromise = null;
  const listeners = [];
  try {
    const quoteCustomerCredits = createNeonCustomerCreditQuotePolicy({ env: workerEnv });
    const transformationEnabled = env.NEON_VIDEO_TRANSFORMATION_WORKER_ENABLED === "true";
    let transformationDependencies = null;
    if (transformationEnabled) {
      if (typeof createTransformationDependencies !== "function") {
        throw new Error("NEON_VIDEO_TRANSFORMATION_WORKER_ENABLED requires an explicit transformation dependency factory; no transformation jobs will be claimed.");
      }
      transformationDependencies = await createTransformationDependencies({
        env: workerEnv, provider, quoteCustomerCredits, workerId: workerId + "-transform"
      });
      if (!transformationDependencies || !Array.isArray(transformationDependencies.adapters) ||
          transformationDependencies.adapters.length < 1 ||
          transformationDependencies.adapters.some(adapter => !adapter || typeof adapter.id !== "string" ||
            !adapter.id.trim() || typeof adapter.submit !== "function" || typeof adapter.poll !== "function" ||
            typeof adapter.download !== "function" || typeof adapter.preflight !== "function") ||
          new Set(transformationDependencies.adapters.map(adapter => adapter.id)).size !== transformationDependencies.adapters.length ||
          typeof transformationDependencies.mediaIO?.prepareInput !== "function" ||
          typeof transformationDependencies.mediaIO?.publish !== "function" ||
          typeof transformationDependencies.visualQa?.inspect !== "function" ||
          typeof transformationDependencies.resolveActualCost !== "function" ||
          typeof transformationDependencies.authorizeJob !== "function" ||
          typeof transformationDependencies.authorizeSubmit !== "function") {
        throw new Error("Neon transformation dependency factory returned an incomplete adapter, private media, visual QA, billing or authorization contract; no transformation jobs will be claimed.");
      }
    }
    if (env.NEON_WORKFLOW_WORKER_ENABLED === "true" && typeof createWorkflowNodeExecutor !== "function") {
      throw new Error("NEON_WORKFLOW_WORKER_ENABLED requires a registered durable workflow node executor factory; no workflow jobs will be claimed.");
    }
    runtime = await createRuntime({
      env: workerEnv, Pool, storage: provider.storage, includeStorage: true,
      createWorkflowNodeExecutor: typeof createWorkflowNodeExecutor === "function"
        ? context => createWorkflowNodeExecutor({ ...context, env: workerEnv, provider, quoteCustomerCredits })
        : null,
      quoteCustomerCredits,
      workerAdapters: provider.adapters,
      workerAuthorizeJob: provider.authorizeJob,
      workerId,
      createDubbingWebhookAudioAdapter,
      dubbingWebhookWorkerId: workerId + "-dubbing",
      onEvidenceCleanupEvent: event => {
        const record = safeEvidenceCleanupEvent(event);
        const line = JSON.stringify(record) + "\n";
        const failed = (typeof record.type === "string" && record.type.endsWith("_failed")) || record.status === "dead_letter";
        (failed ? processRef?.stderr : processRef?.stdout)?.write?.(line);
      },
      ...(transformationEnabled ? {
        transformationAdapters: transformationDependencies.adapters,
        transformationMediaIO: transformationDependencies.mediaIO,
        transformationVisualQa: transformationDependencies.visualQa,
        resolveTransformationActualCost: transformationDependencies.resolveActualCost,
        authorizeTransformationJob: transformationDependencies.authorizeJob,
        authorizeTransformationSubmit: transformationDependencies.authorizeSubmit,
        preflightTransformation: transformationDependencies.preflight,
        transformationWorkerId: transformationDependencies.workerId || workerId + "-transform",
        transformationWorkerProcessOptions: {
          idlePollMs: boundedInteger(env.NEON_TRANSFORMATION_IDLE_POLL_MS, 1500, 10, 60000, "NEON_TRANSFORMATION_IDLE_POLL_MS"),
          activePollMs: boundedInteger(env.NEON_TRANSFORMATION_ACTIVE_POLL_MS, 100, 10, 10000, "NEON_TRANSFORMATION_ACTIVE_POLL_MS"),
          recoveryIntervalMs: boundedInteger(env.NEON_TRANSFORMATION_RECOVERY_INTERVAL_MS, 60000, 1000, 86400000, "NEON_TRANSFORMATION_RECOVERY_INTERVAL_MS"),
          recoveryLimit: boundedInteger(env.NEON_TRANSFORMATION_RECOVERY_LIMIT, 100, 1, 1000, "NEON_TRANSFORMATION_RECOVERY_LIMIT")
        }
      } : {}),
      workerProcessOptions: {
        idlePollMs: boundedInteger(env.NEON_WORKER_IDLE_POLL_MS, 1500, 10, 60000, "NEON_WORKER_IDLE_POLL_MS"),
        activePollMs: boundedInteger(env.NEON_WORKER_ACTIVE_POLL_MS, 100, 10, 10000, "NEON_WORKER_ACTIVE_POLL_MS"),
        recoveryIntervalMs: boundedInteger(env.NEON_WORKER_RECOVERY_INTERVAL_MS, 60000, 1000, 86400000, "NEON_WORKER_RECOVERY_INTERVAL_MS"),
        recoveryLimit: boundedInteger(env.NEON_WORKER_RECOVERY_LIMIT, 100, 1, 1000, "NEON_WORKER_RECOVERY_LIMIT")
      }
    });
    const readiness = await runtime.checkReadiness();
    if (readiness?.workerReady !== true || readiness?.storage?.ready !== true) {
      throw new Error("Neon staging worker startup blocked: PostgreSQL, financial ledger, queue and private storage must all be ready.");
    }
    const started = await runtime.startVideoWorker();
    if (started?.started !== true && started?.reason !== "already_running") {
      throw new Error("Neon staging worker process did not confirm startup.");
    }
    let transformationStarted = null;
    if (transformationEnabled) {
      if (readiness.videoTransformations?.workerReady !== true ||
          typeof runtime.startVideoTransformationWorker !== "function") {
        throw new Error("Neon transformation worker startup blocked: durable transformation schema, fenced queue, private media, billing and visual-QA readiness must all pass.");
      }
      transformationStarted = await runtime.startVideoTransformationWorker();
      if (transformationStarted?.started !== true && transformationStarted?.reason !== "already_running") {
        throw new Error("Neon video-transformation worker process did not confirm startup.");
      }
    }

    let evidenceCleanupStarted = null;
    if (env.NEON_OPERATOR_EVIDENCE_CLEANUP_WORKER_ENABLED === "true") {
      if (readiness.evidenceCleanup?.workerReady !== true ||
          typeof runtime.startEvidenceCleanupWorker !== "function") {
        throw new Error("Operator evidence cleanup worker startup blocked: durable lease queue, worker grants and private storage are not ready.");
      }
      evidenceCleanupStarted = await runtime.startEvidenceCleanupWorker();
      if (evidenceCleanupStarted?.started !== true && evidenceCleanupStarted?.reason !== "already_running") {
        throw new Error("Operator evidence cleanup worker did not confirm startup.");
      }
    }

    let workflowStarted = null;
    if (env.NEON_WORKFLOW_WORKER_ENABLED === "true") {
      if (readiness.workflowExecution?.runtimeReady !== true || typeof runtime.startWorkflowWorker !== "function") {
        throw new Error("Neon workflow worker startup blocked: durable workflow repository and registered node executor are not ready.");
      }
      workflowStarted = await runtime.startWorkflowWorker();
      if (workflowStarted?.started !== true && workflowStarted?.reason !== "already_running") {
        throw new Error("Neon workflow worker process did not confirm startup.");
      }
    }

    let dubbingWebhookStarted = null;
    if (env.ELEVENLABS_DUBBING_WEBHOOK_WORKER_ENABLED === "true") {
      if (readiness.dubbingWebhookWorker?.ready !== true || typeof runtime.startDubbingWebhookWorker !== "function") {
        throw new Error("Neon dubbing webhook worker startup blocked: inbox, tenant targets and governed audio adapter are not ready.");
      }
      dubbingWebhookStarted = await runtime.startDubbingWebhookWorker();
      if (dubbingWebhookStarted?.started !== true && dubbingWebhookStarted?.reason !== "already_running") {
        throw new Error("Neon dubbing webhook worker process did not confirm startup.");
      }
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
        const handler = () => close().catch(error => {
          processRef.stderr?.write?.("Neon staging worker shutdown failed (" + safeErrorCode(error, "WORKER_SHUTDOWN_FAILED") + ").\n");
          processRef.exitCode = 1;
        });
        listeners.push([event, handler]);
        processRef.once(event, handler);
      }
    }
    processRef?.stdout?.write?.("Neon staging worker started: " + JSON.stringify({
      workerId, branch: readiness.branch, adapters: provider.adapters.map(adapter => adapter.provider + ":" + adapter.model),
      transformationWorker: transformationStarted ? "started" : "disabled",
      evidenceCleanupWorker: evidenceCleanupStarted ? "started" : "disabled",
      workflowWorker: workflowStarted ? "started" : "disabled",
      dubbingWebhookWorker: dubbingWebhookStarted ? "started" : "disabled"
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
    process.stderr.write("Neon staging worker failed to start (" + safeErrorCode(error, "WORKER_START_FAILED") + ").\n");
    process.exitCode = 1;
  });
}
