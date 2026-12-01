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
import { createNeonWorkflowWorker } from "./neon-workflow-worker.mjs";
import { createNeonWorkflowNodeExecutor } from "./neon-workflow-node-executor.mjs";
import { createNeonDubbingWebhookRuntime } from "./neon-dubbing-webhook-runtime.mjs";
import { createNeonVideoTransformationRepository } from "./neon-video-transformation-repository.mjs";
import { createNeonVideoTransformationOperatorReviewRepository } from "./neon-video-transformation-operator-review-repository.mjs";
import { createNeonVideoTransformationEvidenceCleanupRepository } from "./neon-video-transformation-evidence-cleanup-repository.mjs";
import { createNeonVideoTransformationEvidenceCleanupWorker } from "./neon-video-transformation-evidence-cleanup-worker.mjs";
import { createNeonVideoTransformationFinancials } from "./neon-video-transformation-financials.mjs";
import { createNeonVideoTransformationWorker, createTransformationActualCostResolver, createTransformationPreflightResolver } from "./neon-video-transformation-worker.mjs";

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
  transformationAdapters = null,
  transformationMediaIO = null,
  transformationVisualQa = null,
  resolveTransformationActualCost = null,
  settleTransformationCustomerCredits = null,
  authorizeTransformationJob = null,
  authorizeTransformationSubmit = null,
  preflightTransformation = null,
  transformationWorkerId = null,
  transformationWorkerProcessOptions = {},
  onEvidenceCleanupEvent = () => {},
  createEvidenceCleanupWorkerProcess = createCloudVideoWorkerProcess,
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
    const videoTransformations = createNeonVideoTransformationRepository({ pool });
    const evidenceCleanupRepository = createNeonVideoTransformationEvidenceCleanupRepository({pool});
    const submissions = createNeonVideoSubmissionLedger({ pool });
    const financials = createNeonVideoFinancials({ pool });
    const videoEnqueue = createNeonVideoEnqueue({ pool });
    const workflowExecutions = createNeonWorkflowExecutionRepository({ pool });
    const workflowAssets = createNeonWorkflowAssetRepository({ pool, storage });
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
    const transformationWorkerRequested = env.NEON_VIDEO_TRANSFORMATION_WORKER_ENABLED === "true";
    let transformationAdapterRegistry = null;
    let transformationActualCostResolver = null;
    let transformationPreflightResolver = null;
    if (transformationWorkerRequested && (!Array.isArray(transformationAdapters) || transformationAdapters.length < 1 ||
        transformationAdapters.some(adapter => !adapter || typeof adapter.id !== "string" || !adapter.id.trim() || adapter.id.length > 80) ||
        new Set(transformationAdapters.map(adapter => adapter.id)).size !== transformationAdapters.length ||
        typeof transformationMediaIO?.prepareInput !== "function" || typeof transformationMediaIO?.publish !== "function" ||
        typeof transformationVisualQa?.inspect !== "function" || typeof resolveTransformationActualCost !== "function" ||
        typeof authorizeTransformationJob !== "function" || typeof authorizeTransformationSubmit !== "function" ||
        typeof quoteCustomerCredits !== "function" ||
        typeof transformationWorkerId !== "string" || !transformationWorkerId.trim())) {
      throw new Error("Neon transformation worker requires explicit adapters, private media I/O, visual QA, actual-cost evidence, customer-credit settlement, authorization and a dedicated worker identity.");
    }
    if (transformationWorkerRequested && (!includeStorage || typeof storage?.checkReadiness !== "function")) {
      throw new Error("Neon transformation worker requires explicitly configured private object storage with a readiness probe.");
    }
    if (transformationWorkerRequested) {
      transformationAdapterRegistry = Object.fromEntries(transformationAdapters.map(adapter => [adapter.id, adapter]));
      transformationActualCostResolver = resolveTransformationActualCost || createTransformationActualCostResolver(transformationAdapterRegistry);
      transformationPreflightResolver = preflightTransformation || createTransformationPreflightResolver(transformationAdapterRegistry);
    }
    const transformationFinancials = transformationWorkerRequested
      ? createNeonVideoTransformationFinancials({ pool, quoteCustomerCredits })
      : null;
    const transformationWorker = transformationWorkerRequested
      ? createNeonVideoTransformationWorker({
          queue, plans: videoTransformations, tasks: videoTransformations.tasks,
          mediaIO: transformationMediaIO, visualQa: transformationVisualQa,
          adapters: transformationAdapterRegistry,
          resolveActualCost: transformationActualCostResolver,
          reserveCustomerCredits: args => transformationFinancials.reserve(args),
          recordTerminalCost: args => transformationFinancials.recordTerminalCost(args),
          settleCustomerCredits: args => transformationFinancials.settle(args),
          releaseCustomerCredits: args => transformationFinancials.releaseVerified(args),
          authorizeJob: authorizeTransformationJob, authorizeSubmit: authorizeTransformationSubmit,
          workerId: transformationWorkerId, env
        })
      : null;
    const transformationWorkerProcess = transformationWorker
      ? createCloudVideoWorkerProcess({ ...workerProcessOptions, ...transformationWorkerProcessOptions, worker: transformationWorker })
      : null;
    const evidenceCleanupWorkerRequested = env.NEON_OPERATOR_EVIDENCE_CLEANUP_WORKER_ENABLED === "true";
    if (evidenceCleanupWorkerRequested && (!includeStorage || storage?.bucket !== "executive-visuals-media" || typeof storage?.remove !== "function" || typeof storage?.checkReadiness !== "function")) {
      throw new Error("Operator evidence cleanup worker requires the explicitly configured private Neon storage adapter.");
    }
    const evidenceCleanupWorker = evidenceCleanupWorkerRequested
      ? createNeonVideoTransformationEvidenceCleanupWorker({repository:evidenceCleanupRepository,storage,
          workerId:(workerId || "neon-staging") + "-evidence-cleanup"}) : null;
    const evidenceCleanupWorkerProcess = evidenceCleanupWorker
      ? createEvidenceCleanupWorkerProcess({ ...workerProcessOptions, worker: evidenceCleanupWorker, onEvent: onEvidenceCleanupEvent }) : null;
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
      const [queueStatus, financialStatus, enqueueStatus, approvalStatus, storageStatus, batch178Status, workflowExecutionStatus, workflowAssetStatus, dubbingWebhookStatus, transformationStatus, transformationFinancialStatus, evidenceCleanupStatus] = await Promise.all([
        queue.checkReadiness(),
        financials.checkReadiness(),
        videoEnqueue.checkReadiness(),
        videoApprovals ? videoApprovals.approvals.checkReadiness() : Promise.resolve(null),
        storage?.checkReadiness ? storage.checkReadiness() : Promise.resolve(null),
        batch178Repositories ? batch178Repositories.checkReadiness() : Promise.resolve(null),
        workflowExecutions.checkReadiness(),
        workflowAssets.checkReadiness(),
        dubbingWebhookRuntime ? dubbingWebhookRuntime.checkReadiness() : Promise.resolve(null),
        videoTransformations.checkReadiness(),
        transformationFinancials ? transformationFinancials.checkReadiness() : Promise.resolve(null),
        evidenceCleanupRepository.checkReadiness()
      ]);
      return Object.freeze({
        backend: "neon-postgres",
        branch: stagingBranchName,
        projectId: stagingIdentity.projectId || null,
        branchId: stagingIdentity.branchId || null,
        endpointId: stagingIdentity.endpointId || null,
        databaseName: stagingIdentity.databaseName || null,
        ready: queueStatus.ready === true && financialStatus.ready === true && enqueueStatus.ready === true &&
          (!storage || storageStatus?.ready === true) && (!transformationWorkerRequested || transformationStatus.ready === true && transformationFinancialStatus?.ready === true) && (!evidenceCleanupWorkerRequested || evidenceCleanupStatus.ready === true && storageStatus?.ready === true),
        applicationDispatchReady: queueStatus.ready === true && financialStatus.ready === true && enqueueStatus.ready === true &&
          approvalStatus?.ready === true && Boolean(storage?.checkReadiness) && storageStatus?.ready === true,
        workerReady: queueStatus.ready === true && financialStatus.ready === true && enqueueStatus.ready === true &&
          Boolean(videoWorker && workerProcess && storage?.checkReadiness) && storageStatus?.ready === true,
        queue: queueStatus,
        financials: financialStatus,
        videoEnqueue: enqueueStatus,
        videoApprovals: approvalStatus || { configured: false, ready: false },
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
        evidenceCleanup: Object.freeze({repository:evidenceCleanupStatus,workerConfigured:Boolean(evidenceCleanupWorker&&evidenceCleanupWorkerProcess),
          workerReady:evidenceCleanupStatus.ready===true&&storageStatus?.ready===true&&storageStatus?.storage==="private"&&storageStatus?.provider==="neon-object-storage"&&Boolean(evidenceCleanupWorker&&evidenceCleanupWorkerProcess),
          ...(evidenceCleanupWorkerProcess?.status()||{running:false,cycles:0,claimed:0,finished:0,recovered:0,failures:0,stopRequested:false,lastCycleAt:null,lastRecoveryAt:null,lastErrorCode:null})}),
        videoTransformations: Object.freeze({
          repository: transformationStatus,
          workerConfigured: Boolean(transformationWorker && transformationWorkerProcess),
          financials: transformationFinancialStatus || { ready: false, configured: false },
          workerReady: transformationStatus.ready === true && transformationFinancialStatus?.ready === true && queueStatus.ready === true &&
            Boolean(transformationWorker && transformationWorkerProcess && storage?.checkReadiness) &&
            storageStatus?.ready === true,
          supportedAdapters: transformationWorker?.listSupported() || [],
          ...(transformationWorkerProcess?.status() || { running: false, cycles: 0, claimed: 0, finished: 0, recovered: 0, failures: 0, stopRequested: false, lastCycleAt: null, lastRecoveryAt: null, lastErrorCode: null })
        }),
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
      videoTransformations,
      createEvidenceCleanupRepository({authorizeOperator}={}) {
        if (closed) throw new Error("Neon staging runtime is closed.");
        return createNeonVideoTransformationEvidenceCleanupRepository({pool,authorizeOperator});
      },
      evidenceCleanupWorker,
      createOperatorReviewRepository({authorizeOperator}={}) {
        if (closed) throw new Error("Neon staging runtime is closed.");
        return createNeonVideoTransformationOperatorReviewRepository({pool,authorizeOperator});
      },
      videoTransformationWorker: transformationWorker,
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
      async submitApprovedTransformation({ planId, ownerId, projectId } = {}) {
        if (!transformationWorker || !transformationWorkerProcess) {
          throw Object.assign(new Error("Neon video-transformation dispatch is disabled; no job was created."),{code:"TRANSFORMATION_WORKER_NOT_READY"});
        }
        if (typeof authorizeTransformationSubmit !== "function") {
          throw new Error("Neon transformation submission requires an explicit authenticated project-authorization callback.");
        }
        const allowed = await authorizeTransformationSubmit({ ownerId, projectId, planId, operation: "submit" });
        if (allowed !== true) throw new Error("Owner/project authorization failed; transformation submission is blocked.");
        const plan = await videoTransformations.get(planId, { ownerId, projectId });
        if (!plan || plan.status !== "approved" || !plan.approval?.approvedAt) {
          throw Object.assign(new Error("Only an approved, owner/project-scoped transformation plan can be queued."),{code:"VIDEO_TRANSFORMATION_PLAN_NOT_APPROVED"});
        }
        if (!transformationWorker.listSupported().includes(plan.approval.adapterId)) {
          throw Object.assign(new Error("The approved transformation adapter is not registered in the dedicated worker."),{code:"TRANSFORMATION_ADAPTER_UNAVAILABLE"});
        }
        const readiness = await checkReadiness();
        if (readiness.videoTransformations?.workerReady !== true) {
          throw Object.assign(new Error("Transformation worker, durable schema, queue and private storage must pass readiness before dispatch."),{code:"TRANSFORMATION_WORKER_NOT_READY"});
        }
        let quote;
        let sourceMetadata={};
        try{
          const sourceAsset=await workflowAssets.get({assetId:plan.sourceAssetId,ownerId,projectId});
          if(!sourceAsset||sourceAsset.id!==plan.sourceAssetId||sourceAsset.ownerId!==ownerId||sourceAsset.projectId!==projectId)
            throw new Error("Source asset metadata is not owner/project scoped.");
          const metadata=sourceAsset.metadata&&typeof sourceAsset.metadata==="object"?sourceAsset.metadata:{};
          sourceMetadata={width:metadata.width??sourceAsset.width??null,height:metadata.height??sourceAsset.height??null};
          quote=await transformationPreflightResolver({ownerId,projectId,plan,sourceMetadata,adapterId:plan.approval.adapterId,requestHash:plan.requestHash});
        }catch{throw Object.assign(new Error("A fresh non-billable provider quote or verified source dimensions could not be obtained. No provider request or credit charge was made."),{code:"VIDEO_TRANSFORM_PREFLIGHT_REJECTED"});}
        const quoteExpiry=Date.parse(String(quote?.expiresAt||""));
        if(!quote||quote.verified!==true||quote.adapterId!==plan.approval.adapterId||
           typeof quote.model!=="string"||!quote.model.trim()||
           !Number.isSafeInteger(quote.estimatedCostMicros)||quote.estimatedCostMicros!==plan.approval.estimatedCostMicros||
           quote.currency!==plan.approval.currency||quote.requestHash!==plan.requestHash||
           typeof quote.evidenceId!=="string"||!quote.evidenceId.trim()||
           !Number.isFinite(quoteExpiry)||quoteExpiry<=Date.now())
          throw Object.assign(new Error("The current provider quote does not exactly match the approved model, request, estimate and currency, or has expired. Requote and reapprove before submission."),{code:"VIDEO_TRANSFORM_PREFLIGHT_REJECTED"});
        const reservedCustomerCredits=quoteCustomerCredits({currency:plan.approval.currency,amountMicros:plan.approval.approvedBudgetMicros});
        if(!Number.isSafeInteger(reservedCustomerCredits)||reservedCustomerCredits<1)
          throw Object.assign(new Error("The approved provider-cost ceiling cannot be converted into a safe customer-credit reservation."),{code:"VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID"});
        const customerCreditQuote={credits:reservedCustomerCredits,creditsPerUsd:quoteCustomerCredits.creditsPerUsd,
          policyVersion:quoteCustomerCredits.policyVersion};
        const preflightQuote={verified:true,adapterId:quote.adapterId,model:quote.model,
          estimatedCostMicros:quote.estimatedCostMicros,currency:quote.currency,requestHash:quote.requestHash,
          expiresAt:new Date(quoteExpiry).toISOString(),evidenceId:quote.evidenceId,pricing:quote.pricing};
        return queue.enqueue({
          ownerId, projectId, jobType: "video.transform",
          input: { planId, adapterId: plan.approval.adapterId, preflightQuote, customerCreditQuote },
          idempotencyKey: "video-transformation:" + planId, maxAttempts: 5
        });
      },
      async startEvidenceCleanupWorker() {
        if (closed) throw new Error("Neon staging runtime is closed.");
        if (!evidenceCleanupWorkerProcess) throw new Error("Operator evidence cleanup worker is disabled.");
        const readiness = await checkReadiness();
        if (readiness.evidenceCleanup?.workerReady !== true) throw new Error("Evidence cleanup worker cannot start until its lease queue, worker grants and private storage all pass readiness.");
        return evidenceCleanupWorkerProcess.start();
      },
      async stopEvidenceCleanupWorker() {
        if (!evidenceCleanupWorkerProcess) return Object.freeze({stopped:true,configured:false});
        return evidenceCleanupWorkerProcess.stop();
      },
      async startVideoTransformationWorker() {
        if (closed) throw new Error("Neon staging runtime is closed.");
        if (!transformationWorker || !transformationWorkerProcess) throw new Error("Neon video-transformation worker is not configured.");
        const readiness = await checkReadiness();
        if (readiness.videoTransformations?.workerReady !== true) {
          throw new Error("Neon transformation worker cannot start until its durable schema, queue and private-storage readiness all pass.");
        }
        return transformationWorkerProcess.start();
      },
      async stopVideoTransformationWorker() {
        if (!transformationWorkerProcess) return Object.freeze({ stopped: true, configured: false });
        return transformationWorkerProcess.stop();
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
        if (transformationWorkerProcess) await transformationWorkerProcess.stop();
        if (evidenceCleanupWorkerProcess) await evidenceCleanupWorkerProcess.stop();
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
