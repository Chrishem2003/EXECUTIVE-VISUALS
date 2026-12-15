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
import { createNeonVideoTransformationRepository } from "./neon-video-transformation-repository.mjs";
import { createNeonVideoTransformationWorker, createTransformationActualCostResolver } from "./neon-video-transformation-worker.mjs";
import { createNeonWorkflowExecutionRepository } from "./neon-workflow-execution-repository.mjs";
import { createNeonWorkflowExecutionApplication } from "./neon-workflow-execution-application.mjs";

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
  workflowExecutionOptions = null,
  workflowAssetUploadUrlTtlSeconds = 300,
  workflowAssetDownloadUrlTtlSeconds = 300,
  workflowAssetBrowserCorsVerified = env.NEON_WORKFLOW_ASSET_CORS_VERIFIED === "true",
  workflowAssetConditionalPutVerified = env.NEON_WORKFLOW_ASSET_CONDITIONAL_PUT_VERIFIED === "true",
  enableVideoApprovals = false,
  workerAdapters = null,
  workerAuthorizeJob = null,
  workerId = null,
  workerProcessOptions = {},
  transformationAdapters = null,
  createTransformationDependencies = null,
  transformationProvider = null,
  transformationMediaIO = null,
  transformationVisualQa = null,
  resolveTransformationActualCost = null,
  settleTransformationCustomerCredits = null,
  authorizeTransformationJob = null,
  authorizeTransformationSubmit = null,
  transformationWorkerId = null,
  transformationWorkerProcessOptions = {}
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
    const videoTransformations = createNeonVideoTransformationRepository({ pool });
    const submissions = createNeonVideoSubmissionLedger({ pool });
    const financials = createNeonVideoFinancials({ pool });
    const videoEnqueue = createNeonVideoEnqueue({ pool });
    const workflowExecutionRequested = env.NEON_WORKFLOW_EXECUTION_APPLICATION_ENABLED === "true";
    let workflowExecutionRepository = null;
    let workflowExecutionApplication = null;
    if (workflowExecutionRequested) {
      if (typeof workflowAuthorizeProjectWrite !== "function" || typeof (workflowAuthorizeProjectRead || workflowAuthorizeProjectWrite) !== "function") {
        throw new Error("Neon workflow execution application requires explicit project read and write authorization.");
      }
      if (workflowExecutionOptions !== null && (!workflowExecutionOptions || typeof workflowExecutionOptions !== "object" || Array.isArray(workflowExecutionOptions))) {
        throw new Error("Neon workflow execution options must be a plain configuration object.");
      }
      workflowExecutionRepository = createNeonWorkflowExecutionRepository({ pool });
      workflowExecutionApplication = createNeonWorkflowExecutionApplication({
        repository: workflowExecutionRepository,
        quoteWorkflow: workflowExecutionOptions?.quoteWorkflow ?? null,
        authorizeProjectWrite: workflowAuthorizeProjectWrite,
        authorizeProjectRead: workflowAuthorizeProjectRead || workflowAuthorizeProjectWrite,
        authorizeProjectApproval: workflowExecutionOptions?.authorizeProjectApproval || workflowAuthorizeProjectWrite,
        audit: workflowExecutionOptions?.audit || (async () => {}),
        isDispatchReady: workflowExecutionOptions?.isDispatchReady || (() => false),
        clock: workflowExecutionOptions?.clock || (() => new Date())
      });
    }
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

    const transformationWorkerRequested = env.NEON_VIDEO_TRANSFORMATION_WORKER_ENABLED === "true";
    let resolvedTransformationDependencies = null;
    if (transformationWorkerRequested && typeof createTransformationDependencies === "function") {
      resolvedTransformationDependencies = await createTransformationDependencies({
        env, pool, storage, queue, workflowAssets, plans: videoTransformations, tasks: videoTransformations.tasks,
        financials, customerCredits: financials, provider: transformationProvider,
        quoteCustomerCredits, workerId: transformationWorkerId
      });
      if (!resolvedTransformationDependencies || typeof resolvedTransformationDependencies !== "object" ||
          Array.isArray(resolvedTransformationDependencies)) {
        throw new Error("Neon transformation dependency factory must return a complete runtime-owned dependency bundle.");
      }
    }
    const resolvedTransformationAdapters = resolvedTransformationDependencies?.adapters ?? transformationAdapters;
    const resolvedTransformationMediaIO = resolvedTransformationDependencies?.mediaIO ?? transformationMediaIO;
    const resolvedTransformationVisualQa = resolvedTransformationDependencies?.visualQa ?? transformationVisualQa;
    const resolvedTransformationActualCost = resolvedTransformationDependencies?.resolveActualCost ?? resolveTransformationActualCost;
    const resolvedTransformationSettlement = resolvedTransformationDependencies?.settleCustomerCredits ?? settleTransformationCustomerCredits;
    const resolvedTransformationAuthorization = resolvedTransformationDependencies?.authorizeJob ?? authorizeTransformationJob;
    const resolvedTransformationSubmitAuthorization = resolvedTransformationDependencies?.authorizeSubmit ?? authorizeTransformationSubmit;
    const resolvedTransformationWorkerId = resolvedTransformationDependencies?.workerId ?? transformationWorkerId;
    let transformationAdapterRegistry = null;
    let transformationActualCostResolver = null;
    if (transformationWorkerRequested && (!Array.isArray(resolvedTransformationAdapters) || resolvedTransformationAdapters.length < 1 ||
        resolvedTransformationAdapters.some(adapter => !adapter || typeof adapter.id !== "string" || !adapter.id.trim() || adapter.id.length > 80) ||
        new Set(resolvedTransformationAdapters.map(adapter => adapter.id)).size !== resolvedTransformationAdapters.length ||
        resolvedTransformationAdapters.some(adapter => typeof adapter.submit !== "function" || typeof adapter.poll !== "function" || typeof adapter.download !== "function" || typeof adapter.preflight !== "function") ||
        typeof resolvedTransformationMediaIO?.prepareInput !== "function" || typeof resolvedTransformationMediaIO?.publish !== "function" ||
        typeof resolvedTransformationVisualQa?.inspect !== "function" || typeof resolvedTransformationActualCost !== "function" ||
        typeof resolvedTransformationSettlement !== "function" || typeof resolvedTransformationAuthorization !== "function" ||
        typeof resolvedTransformationSubmitAuthorization !== "function" ||
        typeof resolvedTransformationWorkerId !== "string" || !resolvedTransformationWorkerId.trim())) {
      throw new Error("Neon transformation worker requires adapters, private media I/O, visual QA, actual-cost evidence, customer-credit settlement, authorization and a dedicated worker identity.");
    }
    if (transformationWorkerRequested && (!includeStorage || typeof storage?.checkReadiness !== "function")) {
      throw new Error("Neon transformation worker requires explicitly configured private object storage with a readiness probe.");
    }
    if (transformationWorkerRequested) {
      transformationAdapterRegistry = Object.fromEntries(resolvedTransformationAdapters.map(adapter => [adapter.id, adapter]));
      transformationActualCostResolver = resolvedTransformationActualCost || createTransformationActualCostResolver(transformationAdapterRegistry);
    }
    const transformationWorker = transformationWorkerRequested
      ? createNeonVideoTransformationWorker({
          queue, plans: videoTransformations, tasks: videoTransformations.tasks,
          mediaIO: resolvedTransformationMediaIO, visualQa: resolvedTransformationVisualQa,
          adapters: transformationAdapterRegistry,
          resolveActualCost: transformationActualCostResolver,
          settleCustomerCredits: resolvedTransformationSettlement,
          authorizeJob: async context => {
            if (context?.operation === "submit" && await resolvedTransformationSubmitAuthorization(context) !== true) return false;
            return await resolvedTransformationAuthorization(context) === true;
          }, workerId: resolvedTransformationWorkerId, env
        })
      : null;
    const transformationWorkerProcess = transformationWorker
      ? createCloudVideoWorkerProcess({ ...workerProcessOptions, ...transformationWorkerProcessOptions, worker: transformationWorker })
      : null;
    let closed = false;
    async function checkReadiness() {
      if (closed) throw new Error("Neon staging runtime is closed.");
      const [queueStatus, financialStatus, enqueueStatus, approvalStatus, storageStatus, workflowAssetStatus, transformationStatus] = await Promise.all([
        queue.checkReadiness(),
        financials.checkReadiness(),
        videoEnqueue.checkReadiness(),
        videoApprovals ? videoApprovals.approvals.checkReadiness() : Promise.resolve(null),
        storage?.checkReadiness ? storage.checkReadiness() : Promise.resolve(null),
        workflowAssets.checkReadiness(),
        transformationWorkerRequested ? videoTransformations.checkReadiness() : Promise.resolve({ configured: false, ready: false })
      ]);
      return Object.freeze({
        backend: "neon-postgres",
        branch: "staging",
        ready: queueStatus.ready === true && financialStatus.ready === true && enqueueStatus.ready === true &&
          (!storage || storageStatus?.ready === true) && (!transformationWorkerRequested || transformationStatus.ready === true),
        applicationDispatchReady: queueStatus.ready === true && financialStatus.ready === true && enqueueStatus.ready === true &&
          approvalStatus?.ready === true && Boolean(storage?.checkReadiness) && storageStatus?.ready === true,
        workerReady: queueStatus.ready === true && financialStatus.ready === true && enqueueStatus.ready === true &&
          Boolean(videoWorker && workerProcess && storage?.checkReadiness) && storageStatus?.ready === true,
        transformationWorkerReady: queueStatus.ready === true && financialStatus.ready === true && transformationStatus.ready === true &&
          Boolean(transformationWorker && transformationWorkerProcess && storage?.checkReadiness) && storageStatus?.ready === true,
        videoTransformations: transformationStatus,
        queue: queueStatus,
        financials: financialStatus,
        videoEnqueue: enqueueStatus,
        videoApprovals: approvalStatus || { configured: false, ready: false },
        storage: storageStatus,
        workflowAssets: workflowAssetStatus,
        workflowExecution: workflowExecutionRepository ? { configured: true, ready: false, dispatchReady: false } : { configured: false, ready: false, dispatchReady: false },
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
      workflowExecutionRepository,
      workflowExecutionApplication,
      videoApprovals,
      customerCredits: financials,
      storage,
      videoWorker,
      transformationWorker,
      transformationWorkerProcess,
      videoTransformations,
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
      async startTransformationWorker() {
        if (closed) throw new Error("Neon staging runtime is closed.");
        if (!transformationWorker || !transformationWorkerProcess) throw new Error("Neon transformation worker is not configured.");
        const readiness = await checkReadiness();
        if (readiness.transformationWorkerReady !== true || readiness.storage?.ready !== true) {
          throw new Error("Neon transformation worker cannot start until transformation, financial, queue and private-storage readiness all pass.");
        }
        return transformationWorkerProcess.start();
      },
      async stopTransformationWorker() {
        if (!transformationWorkerProcess) return Object.freeze({ stopped: true, configured: false });
        return transformationWorkerProcess.stop();
      },
      async close() {
        if (closed) return;
        closed = true;
        if (workerProcess) await workerProcess.stop();
        if (transformationWorkerProcess) await transformationWorkerProcess.stop();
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
