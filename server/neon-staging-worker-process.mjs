import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createNeonStagingRuntime } from "./neon-staging-runtime.mjs";
import { createNeonWorkflowNodeExecutor } from "./neon-workflow-node-executor.mjs";
import { resolveNeonStagingIdentity } from "./neon-staging-identity.mjs";
import { createNeonCustomerCreditQuotePolicy } from "./neon-customer-credit-policy.mjs";
import { createNeonStagingProviderAdapters } from "./neon-staging-provider-adapters.mjs";
import { createNeonPostgresPool } from "./neon-postgres-pool.mjs";
import { createNeonLumaProviderFileRepository } from "./neon-luma-provider-file-repository.mjs";
import { createCloudProjectRepository } from "./cloud-projects.mjs";
import { resolveSupabaseServerKey } from "./supabase-server-credentials.mjs";
import { createNeonStagingWorkflowNodeExecutor } from "./neon-staging-workflow-composition.mjs";
import { extendNeonProviderWithAleph2 } from "./neon-aleph2-provider-extension.mjs";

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
  providerDependencies = {},
  createWorkflowNodeExecutor = async context => createNeonStagingWorkflowNodeExecutor({ ...context, fetchImpl, providerDependencies }),
  createRuntime = createNeonStagingRuntime
} = {}) {
  if (env.NEON_STAGING_WORKER_PROCESS_ENABLED !== "true") {
    throw new Error("Neon staging background worker is disabled; set NEON_STAGING_WORKER_PROCESS_ENABLED=true only on the isolated staging worker service.");
  }
  if (env.NEON_STAGING_RUNTIME_ENABLED !== "true") {
    throw new Error("Neon staging worker requires the explicitly enabled staging runtime.");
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
  resolveNeonStagingIdentity({ env: workerEnv });

  let activeWorkflowAssets = null;
  const workflowAssetsProxy = Object.freeze({
    async get(args = {}) {
      if (typeof activeWorkflowAssets?.get !== "function") {
        throw new Error("Neon workflow asset repository is not ready in this worker runtime.");
      }
      return activeWorkflowAssets.get(args);
    }
  });
  if (!providerDependencies || typeof providerDependencies !== "object" || Array.isArray(providerDependencies)) {
    throw new Error("Neon staging worker provider dependencies must be an object.");
  }
  let resolvedProviderDependencies = { ...providerDependencies };
  let providerDatabasePool = null;
  let provider = null;
  let providerReadiness = null;
  let runtime = null;
  let closed = false;
  let shutdownPromise = null;
  const listeners = [];
  try {
    const lumaRequested = workerEnv.LUMA_VIDEO_ENABLED === "true" && workerEnv.LUMA_VIDEO_ALLOW_REMOTE === "true";
    const hasInjectedLumaRepository = resolvedProviderDependencies.lumaFileRepository ||
      resolvedProviderDependencies.lumaFileService || resolvedProviderDependencies.lumaPrepareInput;
    if (lumaRequested && !hasInjectedLumaRepository) {
      providerDatabasePool = await createNeonPostgresPool({
        connectionString: workerEnv.NEON_DATABASE_URL,
        Pool,
        max: boundedInteger(workerEnv.NEON_POSTGRES_POOL_MAX, 3, 1, 10, "NEON_POSTGRES_POOL_MAX"),
        applicationName: "executive-visuals-neon-luma-provider-files"
      });
      resolvedProviderDependencies.lumaFileRepository = createNeonLumaProviderFileRepository({
        pool: providerDatabasePool
      });
    }
    provider = extendNeonProviderWithAleph2({
      env: workerEnv, fetchImpl,
      provider: createProviderAdapters({
        env: workerEnv, fetchImpl, workflowAssets: workflowAssetsProxy,
        providerDependencies: resolvedProviderDependencies
      })
    });
    if (!provider || !Array.isArray(provider.adapters) ||
        (provider.adapters.length < 1 && !provider.transformation) ||
        !provider.storage || typeof provider.authorizeJob !== "function") {
      throw new Error("Neon staging provider registry returned an incomplete adapter, storage or authorization contract.");
    }
    providerReadiness = typeof provider.checkReadiness === "function"
      ? await provider.checkReadiness()
      : Object.freeze({ ready: true });
    const workflowWorkerRequested = workerEnv.NEON_WORKFLOW_WORKER_ENABLED === "true";
    let cloudProjectRepository = null;
    let workflowAuthorizeProjectWrite = null;
    let workflowAuthorizeProjectRead = null;
    let workflowWorkspaceContext = null;
    if (workflowWorkerRequested) {
      if (workerEnv.AUTH_MODE !== "supabase" || !workerEnv.SUPABASE_URL ||
          workerEnv.CLOUD_PROJECTS_POSTGRES_ENABLED !== "true" ||
          workerEnv.CLOUD_WORKFLOWS_POSTGRES_ENABLED !== "true") {
        throw new Error("Neon workflow worker requires Supabase authentication and both canonical Supabase project/workspace and workflow-definition repositories. SQLite fallback is not permitted.");
      }
      const supabaseServerKey = resolveSupabaseServerKey(workerEnv);
      if (!supabaseServerKey) throw new Error("Neon workflow worker requires a server-side Supabase project repository credential.");
      cloudProjectRepository = createCloudProjectRepository({
        url: workerEnv.SUPABASE_URL, serviceRoleKey: supabaseServerKey, fetchImpl,
        authorize: async ({ ownerId, projectId, action }) => {
          const access = await cloudProjectRepository.getAccess({ ownerId, projectId });
          if (!access) return false;
          return action === "read" || ["owner", "editor"].includes(access.accessRole);
        }
      });
      const workspaceReadiness = await cloudProjectRepository.checkReadiness();
      if (workspaceReadiness?.ready !== true) {
        throw new Error("Neon workflow worker cannot start without the canonical Supabase project/workspace repository.");
      }
      workflowAuthorizeProjectWrite = async ({ ownerId, projectId }) => {
        const access = await cloudProjectRepository.getAccess({ ownerId, projectId });
        return Boolean(access && ["owner", "editor"].includes(access.accessRole));
      };
      workflowAuthorizeProjectRead = async ({ actorId, projectId }) => {
        const access = await cloudProjectRepository.getAccess({ ownerId: actorId, projectId });
        return Boolean(access);
      };
      workflowWorkspaceContext = async ({ ownerId, projectId, signal }) => {
        if (signal?.aborted) throw Object.assign(new Error("Workflow workspace read was aborted."), { code: "WORKFLOW_CANCELLED" });
        const row = await cloudProjectRepository.getWorkspaceDocument({ ownerId, projectId });
        if (!row || !row.document || typeof row.document !== "object" || Array.isArray(row.document)) {
          throw Object.assign(new Error("Authorized Supabase project workspace is unavailable."), { code: "WORKFLOW_WORKSPACE_CONTEXT_UNAVAILABLE" });
        }
        return Object.freeze({ document: row.document, revision: Number(row.revision) || 0, updatedAt: row.updatedAt || null });
      };
    }
    if (providerReadiness?.ready !== true) {
      throw new Error("Neon staging provider-file metadata is not ready on the isolated worker database.");
    }
    const quoteCustomerCredits = createNeonCustomerCreditQuotePolicy({ env: workerEnv });
    if (env.NEON_WORKFLOW_WORKER_ENABLED === "true" && typeof createWorkflowNodeExecutor !== "function") {
      throw new Error("NEON_WORKFLOW_WORKER_ENABLED requires a registered durable workflow node executor factory; no workflow jobs will be claimed.");
    }
    runtime = await createRuntime({
      env: workerEnv, Pool, pool: providerDatabasePool || undefined, storage: provider.storage, includeStorage: true,
      createWorkflowNodeExecutor: typeof createWorkflowNodeExecutor === "function"
        ? context => createWorkflowNodeExecutor({ ...context, env: workerEnv, provider, providerDependencies, quoteCustomerCredits })
        : null,
      quoteCustomerCredits,
      fetchImpl,
      transformationProvider: provider,
      transformationWorkerId: workerId + "-transform",
      transformationWorkerProcessOptions: {
        idlePollMs: boundedInteger(env.NEON_TRANSFORMATION_IDLE_POLL_MS, 1500, 10, 60000, "NEON_TRANSFORMATION_IDLE_POLL_MS"),
        activePollMs: boundedInteger(env.NEON_TRANSFORMATION_ACTIVE_POLL_MS, 100, 10, 10000, "NEON_TRANSFORMATION_ACTIVE_POLL_MS"),
        recoveryIntervalMs: boundedInteger(env.NEON_TRANSFORMATION_RECOVERY_INTERVAL_MS, 60000, 1000, 86400000, "NEON_TRANSFORMATION_RECOVERY_INTERVAL_MS"),
        recoveryLimit: boundedInteger(env.NEON_TRANSFORMATION_RECOVERY_LIMIT, 100, 1, 1000, "NEON_TRANSFORMATION_RECOVERY_LIMIT")
      },
      workerAdapters: provider.adapters.length > 0 ? provider.adapters : null,
      workerAuthorizeJob: provider.authorizeJob,
      workflowAuthorizeProjectWrite,
      workflowAuthorizeProjectRead,
      workflowAuthorizeProjectApproval: workflowAuthorizeProjectWrite,
      workflowWorkspaceContext,
      workerId,
      workerProcessOptions: {
        idlePollMs: boundedInteger(env.NEON_WORKER_IDLE_POLL_MS, 1500, 10, 60000, "NEON_WORKER_IDLE_POLL_MS"),
        activePollMs: boundedInteger(env.NEON_WORKER_ACTIVE_POLL_MS, 100, 10, 10000, "NEON_WORKER_ACTIVE_POLL_MS"),
        recoveryIntervalMs: boundedInteger(env.NEON_WORKER_RECOVERY_INTERVAL_MS, 60000, 1000, 86400000, "NEON_WORKER_RECOVERY_INTERVAL_MS"),
        recoveryLimit: boundedInteger(env.NEON_WORKER_RECOVERY_LIMIT, 100, 1, 1000, "NEON_WORKER_RECOVERY_LIMIT")
      },
      workflowAssetCleanupWorkerProcessOptions: {
        idlePollMs: boundedInteger(env.NEON_WORKFLOW_ASSET_CLEANUP_IDLE_POLL_MS, 60000, 1000, 3600000, "NEON_WORKFLOW_ASSET_CLEANUP_IDLE_POLL_MS"),
        activePollMs: boundedInteger(env.NEON_WORKFLOW_ASSET_CLEANUP_ACTIVE_POLL_MS, 500, 100, 10000, "NEON_WORKFLOW_ASSET_CLEANUP_ACTIVE_POLL_MS"),
        recoveryIntervalMs: boundedInteger(env.NEON_WORKFLOW_ASSET_CLEANUP_RECOVERY_INTERVAL_MS, 60000, 1000, 86400000, "NEON_WORKFLOW_ASSET_CLEANUP_RECOVERY_INTERVAL_MS"),
        recoveryLimit: boundedInteger(env.NEON_WORKFLOW_ASSET_CLEANUP_RECOVERY_LIMIT, 100, 1, 1000, "NEON_WORKFLOW_ASSET_CLEANUP_RECOVERY_LIMIT")
      }
    });
    activeWorkflowAssets = runtime.workflowAssets || null;
    const readiness = await runtime.checkReadiness();
    if (readiness?.workerReady !== true || readiness?.storage?.ready !== true) {
      throw new Error("Neon staging worker startup blocked: PostgreSQL, financial ledger, queue and private storage must all be ready.");
    }
    let started = null;
    if (provider.adapters.length > 0) {
      started = await runtime.startVideoWorker();
      if (started?.started !== true && started?.reason !== "already_running") {
        throw new Error("Neon staging worker process did not confirm startup.");
      }
    }
    let transformationStarted = null;
    if (env.NEON_VIDEO_TRANSFORMATION_WORKER_ENABLED === "true") {
      if (readiness.videoTransformations?.workerReady !== true ||
          typeof runtime.startVideoTransformationWorker !== "function") {
        throw new Error("Neon video transformation worker startup blocked: migration, queue, private storage and billing readiness must pass.");
      }
      transformationStarted = await runtime.startVideoTransformationWorker();
      if (transformationStarted?.started !== true && transformationStarted?.reason !== "already_running") {
        throw new Error("Neon video transformation worker process did not confirm startup.");
      }
    }
    let workflowStarted = null;
    let assetCleanupStarted = null;
    if (env.NEON_WORKFLOW_ASSET_CLEANUP_WORKER_ENABLED === "true") {
      if (readiness.workflowExecution?.assetCleanupReady !== true ||
          typeof runtime.startWorkflowAssetCleanupWorker !== "function") {
        throw new Error("Neon workflow asset cleanup startup blocked: cleanup migration, worker-only RPC privileges and private storage are not ready.");
      }
      assetCleanupStarted = await runtime.startWorkflowAssetCleanupWorker();
      if (assetCleanupStarted?.started !== true && assetCleanupStarted?.reason !== "already_running") {
        throw new Error("Neon workflow asset cleanup worker process did not confirm startup.");
      }
    }
    if (env.NEON_WORKFLOW_WORKER_ENABLED === "true") {
      if (readiness.workflowExecution?.runtimeReady !== true || typeof runtime.startWorkflowWorker !== "function") {
        throw new Error("Neon workflow worker startup blocked: durable workflow repository and registered node executor are not ready.");
      }
      workflowStarted = await runtime.startWorkflowWorker();
      if (workflowStarted?.started !== true && workflowStarted?.reason !== "already_running") {
        throw new Error("Neon workflow worker process did not confirm startup.");
      }
    }

    const close = () => {
      if (shutdownPromise) return shutdownPromise;
      closed = true;
      shutdownPromise = (async () => {
        for (const [event, handler] of listeners) processRef?.removeListener?.(event, handler);
        try {
          await runtime.close();
        } finally {
          if (providerDatabasePool) { try { await providerDatabasePool.end(); } catch {} }
          activeWorkflowAssets = null;
        }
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
      workerId, branch: readiness.branch, adapters: provider.adapters.map(adapter => adapter.provider + ":" + adapter.model),
      providerReadiness,
      workflowWorker: workflowStarted ? "started" : "disabled",
      workflowAssetCleanupWorker: assetCleanupStarted ? "started" : "disabled",
      videoTransformationWorker: transformationStarted ? "started" : "disabled"
    }) + "\n");
    return Object.freeze({ runtime, readiness, providerReadiness, workerId, close, isClosed: () => closed });
  } catch (error) {
    if (runtime && typeof runtime.close === "function") {
      try { await runtime.close(); } catch {}
    }
    if (providerDatabasePool) { try { await providerDatabasePool.end(); } catch {} }
    throw error;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startNeonStagingWorkerProcess().catch(error => {
    process.stderr.write("Neon staging worker failed to start: " + String(error?.message || error) + "\n");
    process.exitCode = 1;
  });
}
