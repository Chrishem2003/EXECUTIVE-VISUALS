import { createNeonPostgresPool } from "./neon-postgres-pool.mjs";
import { createNeonPostgresQueue } from "./neon-postgres-queue.mjs";
import { createNeonVideoSubmissionLedger } from "./neon-postgres-video-submissions.mjs";
import { createNeonVideoFinancials } from "./neon-postgres-video-financials.mjs";
import { createNeonVideoEnqueue } from "./neon-postgres-video-enqueue.mjs";
import { createNeonVideoGenerationRepositories } from "./neon-postgres-video-approvals.mjs";
import { createNeonObjectStorage } from "./neon-object-storage.mjs";
import { createNeonWorkflowAssetRepository } from "./neon-workflow-asset-repository.mjs";
import { createNeonWorkflowAssetUploadService } from "./neon-workflow-asset-upload-service.mjs";
import { createNeonCloudVideoWorker } from "./neon-cloud-video-worker.mjs";
import { createCloudVideoWorkerProcess } from "./cloud-video-worker-process.mjs";

/**
 * Compose the isolated Neon adapters without changing the active Supabase
 * runtime. Construction is opt-in and performs no database or storage I/O.
 * Call checkReadiness explicitly when an operator is ready to probe staging.
 */
export async function createNeonStagingRuntime({
  env = process.env,
  Pool,
  pool: suppliedPool,
  storage: suppliedStorage = null,
  storageOptions = {},
  includeStorage = false,
  quoteCustomerCredits = null,
  workflowAuthorizeProjectWrite = null,
  workflowAuthorizeProjectRead = null,
  workflowAssetUploadUrlTtlSeconds = 300,
  workflowAssetDownloadUrlTtlSeconds = 300,
  workflowAssetBrowserCorsVerified = env.NEON_WORKFLOW_ASSET_CORS_VERIFIED === "true",
  workflowAssetConditionalPutVerified = env.NEON_WORKFLOW_ASSET_CONDITIONAL_PUT_VERIFIED === "true",
  enableVideoApprovals = false,
  workerAdapters = null,
  workerAuthorizeJob = null,
  workerId = null,
  workerProcessOptions = {}
} = {}) {
  if (env.NEON_STAGING_RUNTIME_ENABLED !== "true") {
    throw new Error("Neon staging runtime is disabled; set NEON_STAGING_RUNTIME_ENABLED=true only for the isolated staging worker.");
  }
  if (env.NEON_STAGING_BRANCH_NAME !== "staging") {
    throw new Error("Neon runtime requires the explicitly named staging branch.");
  }
  if (env.SUPABASE_URL && env.NEON_DATABASE_URL && env.NEON_DATABASE_URL === env.SUPABASE_URL) {
    throw new Error("Neon staging database URL must not reuse the Supabase API URL.");
  }

  const pool = suppliedPool || await createNeonPostgresPool({
    connectionString: env.NEON_DATABASE_URL,
    Pool,
    max: Number(env.NEON_POSTGRES_POOL_MAX || 3),
    applicationName: "executive-visuals-neon-staging"
  });
  let storage = suppliedStorage;
  try {
    if (includeStorage && !storage) storage = createNeonObjectStorage(storageOptions);
    if (storage && typeof storage.bucket === "string" && storage.bucket !== "executive-visuals-media") {
      throw new Error("Neon staging runtime requires the canonical executive-visuals-media bucket until asset metadata and cleanup contracts support configurable buckets.");
    }
    const queue = createNeonPostgresQueue({ pool });
    const submissions = createNeonVideoSubmissionLedger({ pool });
    const financials = createNeonVideoFinancials({ pool });
    const videoEnqueue = createNeonVideoEnqueue({ pool });
    const workflowAssets = createNeonWorkflowAssetRepository({ pool, storage });
    const workflowAssetUploads = storage && typeof workflowAuthorizeProjectWrite === "function"
      ? createNeonWorkflowAssetUploadService({
          assets: workflowAssets,
          storage,
          authorizeProjectWrite: workflowAuthorizeProjectWrite,
          authorizeProjectRead: workflowAuthorizeProjectRead || workflowAuthorizeProjectWrite,
          uploadUrlTtlSeconds: workflowAssetUploadUrlTtlSeconds,
          downloadUrlTtlSeconds: workflowAssetDownloadUrlTtlSeconds,
          assertUploadReady: async () => (await checkReadiness()).assetUploadReady === true,
          assertDownloadReady: async () => (await checkReadiness()).assetDownloadReady === true
        })
      : null;
    const workerRequested = workerAdapters !== null || workerAuthorizeJob !== null || workerId !== null;
    if (enableVideoApprovals !== true && enableVideoApprovals !== false) {
      throw new Error("Neon video approval composition flag must be boolean.");
    }
    const videoApprovals = enableVideoApprovals === true && typeof quoteCustomerCredits === "function"
      ? createNeonVideoGenerationRepositories({ pool, videoEnqueue, quoteCustomerCredits })
      : null;
    if (enableVideoApprovals === true && typeof quoteCustomerCredits !== "function") {
      throw new Error("Neon video approvals require the server-side customer-credit quote policy.");
    }
    if (workerRequested && (!Array.isArray(workerAdapters) || workerAdapters.length < 1 ||
        typeof workerAuthorizeJob !== "function" || typeof workerId !== "string" || !workerId.trim() ||
        typeof quoteCustomerCredits !== "function")) {
      throw new Error("Neon video worker composition requires adapters, authorization, worker identity and the server-side customer-credit quote policy together.");
    }
    if (workerRequested && (!includeStorage || typeof storage?.checkReadiness !== "function")) {
      throw new Error("Neon video worker composition requires explicitly configured private object storage with a readiness probe.");
    }
    const workerRuntime = { backend: "neon-postgres", branch: "staging",
      queue, submissions, financials, customerCredits: financials };
    const videoWorker = workerRequested
      ? createNeonCloudVideoWorker({ runtime: workerRuntime, workerId, adapters: workerAdapters,
          authorizeJob: workerAuthorizeJob, quoteCustomerCredits, env })
      : null;
    const workerProcess = videoWorker
      ? createCloudVideoWorkerProcess({ ...workerProcessOptions, worker: videoWorker })
      : null;
    let closed = false;
    async function checkReadiness() {
      if (closed) throw new Error("Neon staging runtime is closed.");
      const [queueStatus, financialStatus, enqueueStatus, approvalStatus, storageStatus, workflowAssetStatus] = await Promise.all([
        queue.checkReadiness(),
        financials.checkReadiness(),
        videoEnqueue.checkReadiness(),
        videoApprovals ? videoApprovals.approvals.checkReadiness() : Promise.resolve(null),
        storage?.checkReadiness ? storage.checkReadiness() : Promise.resolve(null),
        workflowAssets.checkReadiness()
      ]);
      return Object.freeze({
        backend: "neon-postgres",
        branch: "staging",
        ready: queueStatus.ready === true && financialStatus.ready === true && enqueueStatus.ready === true &&
          (!storage || storageStatus?.ready === true),
        applicationDispatchReady: queueStatus.ready === true && financialStatus.ready === true && enqueueStatus.ready === true &&
          approvalStatus?.ready === true && Boolean(storage?.checkReadiness) && storageStatus?.ready === true,
        workerReady: queueStatus.ready === true && financialStatus.ready === true && enqueueStatus.ready === true &&
          Boolean(videoWorker && workerProcess && storage?.checkReadiness) && storageStatus?.ready === true,
        queue: queueStatus,
        financials: financialStatus,
        videoEnqueue: enqueueStatus,
        videoApprovals: approvalStatus || { configured: false, ready: false },
        storage: storageStatus,
        workflowAssets: workflowAssetStatus,
        assetUploadConfigured: Boolean(workflowAssetUploads),
        assetDownloadReady: Boolean(workflowAssetUploads && storageStatus?.ready === true && workflowAssetStatus.ready === true && workflowAssetBrowserCorsVerified === true),
        assetDownloadBlocker: !workflowAssetUploads ? "WORKFLOW_ASSET_UPLOAD_SERVICE_NOT_CONFIGURED"
          : storageStatus?.ready !== true ? "WORKFLOW_ASSET_STORAGE_NOT_READY"
          : workflowAssetStatus.ready !== true ? "WORKFLOW_ASSET_REGISTRY_NOT_READY"
          : workflowAssetBrowserCorsVerified !== true ? "WORKFLOW_ASSET_BROWSER_CORS_NOT_VERIFIED" : null,
        assetUploadReady: Boolean(workflowAssetUploads && storageStatus?.ready === true && workflowAssetStatus.ready === true && workflowAssetBrowserCorsVerified === true && workflowAssetConditionalPutVerified === true),
        assetUploadBlocker: !workflowAssetUploads ? "WORKFLOW_ASSET_UPLOAD_SERVICE_NOT_CONFIGURED"
          : storageStatus?.ready !== true ? "WORKFLOW_ASSET_STORAGE_NOT_READY"
          : workflowAssetStatus.ready !== true ? "WORKFLOW_ASSET_REGISTRY_NOT_READY"
          : workflowAssetBrowserCorsVerified !== true ? "WORKFLOW_ASSET_BROWSER_CORS_NOT_VERIFIED"
          : workflowAssetConditionalPutVerified !== true ? "WORKFLOW_ASSET_CONDITIONAL_PUT_NOT_VERIFIED" : null,
        videoWorker: Object.freeze({
          configured: Boolean(videoWorker),
          supportedAdapters: videoWorker?.listSupported() || [],
          ...(workerProcess?.status() || { running: false, cycles: 0, claimed: 0, finished: 0, recovered: 0, failures: 0, stopRequested: false, lastCycleAt: null, lastRecoveryAt: null, lastErrorCode: null })
        })
      });
    }

    return Object.freeze({
      backend: "neon-postgres",
      branch: "staging",
      queue,
      submissions,
      financials,
      videoEnqueue,
      workflowAssets,
      workflowAssetUploads,
      videoApprovals,
      customerCredits: financials,
      storage,
      videoWorker,
      checkReadiness,
      async startVideoWorker() {
        if (closed) throw new Error("Neon staging runtime is closed.");
        if (!videoWorker || !workerProcess) throw new Error("Neon video worker is not configured.");
        const readiness = await checkReadiness();
        if (readiness.workerReady !== true || readiness.storage?.ready !== true) {
          throw new Error("Neon video worker cannot start until worker, financial and private-storage readiness all pass.");
        }
        return workerProcess.start();
      },
      async stopVideoWorker() {
        if (!workerProcess) return Object.freeze({ stopped: true, configured: false });
        return workerProcess.stop();
      },
      async close() {
        if (closed) return;
        closed = true;
        if (workerProcess) await workerProcess.stop();
        if (typeof pool.end === "function") await pool.end();
      }
    });
  } catch (error) {
    if (!suppliedPool && typeof pool.end === "function") {
      try { await pool.end(); } catch {}
    }
    throw error;
  }
}
