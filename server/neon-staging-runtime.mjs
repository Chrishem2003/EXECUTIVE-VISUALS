import { createNeonPostgresPool } from "./neon-postgres-pool.mjs";
import { resolveNeonStagingIdentity } from "./neon-staging-identity.mjs";
import { createNeonPostgresQueue } from "./neon-postgres-queue.mjs";
import { createNeonVideoSubmissionLedger } from "./neon-postgres-video-submissions.mjs";
import { createNeonVideoFinancials } from "./neon-postgres-video-financials.mjs";
import { createNeonVideoEnqueue } from "./neon-postgres-video-enqueue.mjs";
import { createNeonVideoGenerationRepositories } from "./neon-postgres-video-approvals.mjs";
import { createNeonBatch178Repositories } from "./neon-batch178-repositories.mjs";
import { createNeonObjectStorage } from "./neon-object-storage.mjs";
import { createNeonCloudVideoWorker } from "./neon-cloud-video-worker.mjs";
import { createCloudVideoWorkerProcess } from "./cloud-video-worker-process.mjs";
import { createNeonWorkflowExecutionRepository } from "./neon-workflow-execution-repository.mjs";
import { createNeonWorkflowAssetRepository } from "./neon-workflow-asset-repository.mjs";
import { createNeonVideoTransformationRepository } from "./neon-video-transformation-repository.mjs";
import { createNeonWorkflowWorker } from "./neon-workflow-worker.mjs";
import { createNeonWorkflowNodeExecutor } from "./neon-workflow-node-executor.mjs";
import { createNeonDubbingWebhookRuntime } from "./neon-dubbing-webhook-runtime.mjs";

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
  enableVideoApprovals = false,
  enableBatch178Persistence = true,
  workerAdapters = null,
  workerAuthorizeJob = null,
  workerId = null,
  workerProcessOptions = {},
  workflowNodeExecutor = null,
  createWorkflowNodeExecutor = null,
  workflowWorkerProcessOptions = {},
  createDubbingWebhookAudioAdapter = null,
  dubbingWebhookWorkerId = null,
  dubbingWebhookWorkerProcessOptions = {},
  fetchImpl = globalThis.fetch
} = {}) {
  if (env.NEON_STAGING_RUNTIME_ENABLED !== "true") {
    throw new Error("Neon staging runtime is disabled; set NEON_STAGING_RUNTIME_ENABLED=true only for the isolated staging worker.");
  }
  const expectedDatabaseRole = env.NEON_STAGING_WORKER_PROCESS_ENABLED === "true"
    ? "executive_visuals_worker_login" : "executive_visuals_api_login";
  const stagingIdentity = resolveNeonStagingIdentity({ env, requireEndpointBinding: !suppliedPool, expectedRole: expectedDatabaseRole });
  const stagingBranchName = stagingIdentity.branchName;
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
    const workflowExecutions = createNeonWorkflowExecutionRepository({ pool });
    const workflowAssets = createNeonWorkflowAssetRepository({ pool, storage });
    const videoTransformations = createNeonVideoTransformationRepository({ pool });
    if (typeof enableBatch178Persistence !== "boolean") throw new Error("Batch 178 persistence composition flag must be boolean.");
    const batch178Repositories = enableBatch178Persistence ? createNeonBatch178Repositories({ pool }) : null;
    const workerRequested = workerAdapters !== null;
    const workflowWorkerRequested = env.NEON_WORKFLOW_WORKER_ENABLED === "true";
    if (enableVideoApprovals !== true && enableVideoApprovals !== false) {
      throw new Error("Neon video approval composition flag must be boolean.");
    }
    const videoApprovals = enableVideoApprovals === true && typeof quoteCustomerCredits === "function"
      ? createNeonVideoGenerationRepositories({ pool, quoteCustomerCredits })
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
    const workerRuntime = { backend: "neon-postgres", branch: stagingBranchName,
      queue, submissions, financials, customerCredits: financials };
    const videoWorker = workerRequested
      ? createNeonCloudVideoWorker({ runtime: workerRuntime, workerId, adapters: workerAdapters,
          authorizeJob: workerAuthorizeJob, quoteCustomerCredits, env })
      : null;
    const workerProcess = videoWorker
      ? createCloudVideoWorkerProcess({ ...workerProcessOptions, worker: videoWorker })
      : null;
    let resolvedWorkflowNodeExecutor = workflowNodeExecutor;
    if (workflowWorkerRequested && typeof resolvedWorkflowNodeExecutor !== "function" && typeof createWorkflowNodeExecutor !== "function") {
      resolvedWorkflowNodeExecutor = createNeonWorkflowNodeExecutor({ assets: workflowAssets, storage });
    }
    if (workflowWorkerRequested && typeof resolvedWorkflowNodeExecutor !== "function" && typeof createWorkflowNodeExecutor === "function") {
      resolvedWorkflowNodeExecutor = await createWorkflowNodeExecutor({
        env, queue, repository: workflowExecutions, storage, workerAdapters, workerId, quoteCustomerCredits,
        authorizeJob: workerAuthorizeJob, submissions, financials, customerCredits: financials,
        videoApprovals, batch178Repositories, workflowAssets
      });
    }
    if (workflowWorkerRequested && (typeof resolvedWorkflowNodeExecutor !== "function" || typeof workerAuthorizeJob !== "function" || typeof workerId !== "string" || !workerId.trim())) {
      throw new Error("Neon workflow worker requires an explicit node executor, project authorization contract and worker identity.");
    }
    const workflowWorker = workflowWorkerRequested && typeof resolvedWorkflowNodeExecutor === "function"
      ? createNeonWorkflowWorker({ workerId, queue, repository: workflowExecutions,
          authorizeJob: workerAuthorizeJob, executeNode: resolvedWorkflowNodeExecutor,
          leaseSeconds: workflowWorkerProcessOptions.leaseSeconds || 90,
          heartbeatIntervalMs: workflowWorkerProcessOptions.heartbeatIntervalMs || 15000 })
      : null;
    const workflowWorkerProcess = workflowWorker
      ? createCloudVideoWorkerProcess({ ...workerProcessOptions, ...workflowWorkerProcessOptions, worker: workflowWorker })
      : null;

    const dubbingWebhookWorkerRequested = env.ELEVENLABS_DUBBING_WEBHOOK_WORKER_ENABLED === "true";
    if (dubbingWebhookWorkerRequested && typeof createDubbingWebhookAudioAdapter !== "function") {
      throw new Error("ElevenLabs dubbing webhook worker requires an explicit governed audio-adapter composition; no webhook jobs will be claimed.");
    }
    const resolvedDubbingWebhookWorkerId = dubbingWebhookWorkerId || (typeof workerId === "string" ? workerId + "-dubbing" : null);
    let dubbingWebhookRuntime = null;
    if (dubbingWebhookWorkerRequested) {
      if (typeof resolvedDubbingWebhookWorkerId !== "string" || !resolvedDubbingWebhookWorkerId.trim() || resolvedDubbingWebhookWorkerId.length > 128) {
        throw new Error("ElevenLabs dubbing webhook worker requires a bounded dedicated worker identity.");
      }
      const audioAdapter = await createDubbingWebhookAudioAdapter({
        env, pool, storage, financials, customerCredits: financials,
        batch178Repositories, workerId: resolvedDubbingWebhookWorkerId, fetchImpl
      });
      dubbingWebhookRuntime = createNeonDubbingWebhookRuntime({
        pool, workerId: resolvedDubbingWebhookWorkerId, audioAdapter,
        processOptions: dubbingWebhookWorkerProcessOptions
      });
    }
    let closed = false;
    async function checkReadiness() {
      if (closed) throw new Error("Neon staging runtime is closed.");
      const [queueStatus, financialStatus, enqueueStatus, approvalStatus, storageStatus, batch178Status, workflowExecutionStatus, workflowAssetStatus, dubbingWebhookStatus, transformationStatus] = await Promise.all([
        queue.checkReadiness(),
        financials.checkReadiness(),
        videoEnqueue.checkReadiness(),
        videoApprovals ? videoApprovals.approvals.checkReadiness() : Promise.resolve(null),
        storage?.checkReadiness ? storage.checkReadiness() : Promise.resolve(null),
        batch178Repositories ? batch178Repositories.checkReadiness() : Promise.resolve(null),
        workflowExecutions.checkReadiness(),
        workflowAssets.checkReadiness(),
        dubbingWebhookRuntime ? dubbingWebhookRuntime.checkReadiness() : Promise.resolve(null),
        videoTransformations.checkReadiness()
      ]);
      return Object.freeze({
        backend: "neon-postgres",
        branch: stagingBranchName,
        projectId: stagingIdentity.projectId || null,
        branchId: stagingIdentity.branchId || null,
        endpointId: stagingIdentity.endpointId || null,
        databaseName: stagingIdentity.databaseName || null,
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
        videoTransformations: Object.freeze({ configured: true, ...transformationStatus }),
        batch178Persistence: batch178Status || { configured: false, ready: false },
        workflowExecution: Object.freeze({
          backend: "neon-postgres",
          storageReady: workflowExecutionStatus.ready === true && workflowAssetStatus.ready === true,
          assetRegistryReady: workflowAssetStatus.ready === true,
          runtimeReady: Boolean((workflowWorker && workflowWorkerProcess) || env.NEON_WORKFLOW_WORKER_RELEASE_READY === "true"),
          dispatchReady: env.NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED === "true" &&
            Boolean((workflowWorker && workflowWorkerProcess) || env.NEON_WORKFLOW_WORKER_RELEASE_READY === "true"),
          roleKind: workflowExecutionStatus.roleKind,
          blocker: workflowExecutionStatus.ready !== true ? (workflowExecutionStatus.schemaReady === true ? "NEON_WORKFLOW_ROLE_PRIVILEGES_INVALID" : "NEON_WORKFLOW_MIGRATION_NOT_READY")
             : workflowAssetStatus.ready !== true ? "NEON_WORKFLOW_ASSET_REGISTRY_NOT_READY"
            : !(workflowWorker && workflowWorkerProcess) && env.NEON_WORKFLOW_WORKER_RELEASE_READY !== "true" ? (env.NEON_WORKFLOW_WORKER_ENABLED !== "true" ? "NEON_WORKFLOW_WORKER_DISABLED" : "NEON_WORKFLOW_NODE_EXECUTOR_NOT_REGISTERED")
            : env.NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED !== "true" ? "NEON_WORKFLOW_DISPATCH_DISABLED" : null,
          blockers: Object.freeze(workflowExecutionStatus.ready !== true
            ? [workflowExecutionStatus.schemaReady === true ? "NEON_WORKFLOW_ROLE_PRIVILEGES_INVALID" : "NEON_WORKFLOW_MIGRATION_NOT_READY"]
            : [...(workflowAssetStatus.ready === true ? [] : ["NEON_WORKFLOW_ASSET_REGISTRY_NOT_READY"]),
              ...(env.CLOUD_WORKFLOWS_POSTGRES_ENABLED==="true"?[]:["SQLITE_WORKFLOW_DEFINITIONS_NOT_PORTED"]),
              ...((workflowWorker && workflowWorkerProcess) || env.NEON_WORKFLOW_WORKER_RELEASE_READY === "true" ? [] : [env.NEON_WORKFLOW_WORKER_ENABLED !== "true" ? "NEON_WORKFLOW_WORKER_DISABLED" : "NEON_WORKFLOW_NODE_EXECUTOR_NOT_REGISTERED"]),
              "SQLITE_WORKSPACE_ASSET_CONTEXT_NOT_PORTED","WORKFLOW_USAGE_SETTLEMENT_NOT_PORTED",
              ...(env.NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED==="true"?[]:["NEON_WORKFLOW_DISPATCH_DISABLED"])]),
          repository: workflowExecutionStatus,
          assets: workflowAssetStatus
        }),
        storage: storageStatus,
        dubbingWebhookWorker: dubbingWebhookStatus ? Object.freeze({
          ...dubbingWebhookStatus,
          ready: dubbingWebhookStatus.ready === true && batch178Status?.ready === true &&
            financialStatus.ready === true && storageStatus?.ready === true,
          checks: Object.freeze({
            ...(dubbingWebhookStatus.checks || {}),
            taskPersistence: batch178Status?.ready === true,
            financials: financialStatus.ready === true,
            privateStorage: storageStatus?.ready === true
          })
        }) : Object.freeze({ configured: false, ready: false, process: { running: false } }),
        videoWorker: Object.freeze({
          configured: Boolean(videoWorker),
          supportedAdapters: videoWorker?.listSupported() || [],
          ...(workerProcess?.status() || { running: false, cycles: 0, claimed: 0, finished: 0, recovered: 0, failures: 0, stopRequested: false, lastCycleAt: null, lastRecoveryAt: null, lastErrorCode: null })
        })
      });
    }

    return Object.freeze({
      backend: "neon-postgres",
      branch: stagingBranchName,
      identity: stagingIdentity,
      queue,
      submissions,
      financials,
      videoEnqueue,
      workflowExecutions,
      workflowAssets,
      videoTransformations,
      workflowWorker,
      dubbingWebhookWorker: dubbingWebhookRuntime ? Object.freeze({
        workerId: dubbingWebhookRuntime.workerId,
        status: () => dubbingWebhookRuntime.status(),
        async checkReadiness() {
          const readiness = await checkReadiness();
          return readiness.dubbingWebhookWorker;
        }
      }) : null,
      videoApprovals,
      batch178Repositories,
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
      async startWorkflowWorker() {
        if (closed) throw new Error("Neon staging runtime is closed.");
        if (!workflowWorker || !workflowWorkerProcess) throw new Error("Neon workflow worker is not configured with a registered node executor.");
        const readiness = await checkReadiness();
        if (readiness.workflowExecution?.runtimeReady !== true || readiness.workflowExecution?.storageReady !== true || readiness.workflowExecution?.assetRegistryReady !== true) {
          throw new Error("Neon workflow worker cannot start until durable workflow tables and the node executor are ready.");
        }
        return workflowWorkerProcess.start();
      },
      async stopWorkflowWorker() {
        if (!workflowWorkerProcess) return Object.freeze({ stopped: true, configured: false });
        return workflowWorkerProcess.stop();
      },
      async startDubbingWebhookWorker() {
        if (closed) throw new Error("Neon staging runtime is closed.");
        if (!dubbingWebhookRuntime) throw new Error("Neon dubbing webhook worker is not configured.");
        const readiness = await checkReadiness();
        if (readiness.dubbingWebhookWorker?.ready !== true ||
            readiness.batch178Persistence?.ready !== true ||
            readiness.financials?.ready !== true ||
            readiness.storage?.ready !== true) {
          throw new Error("Neon dubbing webhook worker cannot start until its inbox, task lease schema, financial ledger and private storage all pass readiness.");
        }
        return dubbingWebhookRuntime.start();
      },
      async stopDubbingWebhookWorker() {
        if (!dubbingWebhookRuntime) return Object.freeze({ stopped: true, configured: false });
        return dubbingWebhookRuntime.stop();
      },
      async close() {
        if (closed) return;
        closed = true;
        if (workerProcess) await workerProcess.stop();
        if (workflowWorkerProcess) await workflowWorkerProcess.stop();
        if (dubbingWebhookRuntime) await dubbingWebhookRuntime.close();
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
