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
import { createNeonWorkflowExecutionApplication } from "./neon-workflow-execution-application.mjs";
import { createNeonWorkflowFinancialQuoteService } from "./neon-workflow-financial-quote-service.mjs";
import { createNeonWorkflowProductionPolicyQuoteGuard } from "./neon-workflow-production-policy-guard.mjs";
import { createNeonWorkflowProviderCostEstimator } from "./neon-workflow-provider-cost-estimator.mjs";
import { createNeonWorkflowProviderCostSettlementResolver } from "./neon-workflow-provider-cost-settlement.mjs";
import { createNeonWorkflowProviderOperationRepository } from "./neon-workflow-provider-operation-repository.mjs";
import { createNeonWorkflowDubbingRepository } from "./neon-workflow-dubbing-repository.mjs";
import { createNeonWorkflowElevenLabsWebhookRuntime } from "./neon-workflow-elevenlabs-dubbing-webhooks.mjs";
import { createNeonWorkflowAssetRepository } from "./neon-workflow-asset-repository.mjs";
import { createNeonWorkflowAssetUploadService } from "./neon-workflow-asset-upload-service.mjs";
import { createNeonWorkflowAssetCleanupWorker } from "./neon-workflow-asset-cleanup-worker.mjs";
import { validateNeonWorkflowAssetAcceptanceReceipt } from "./neon-workflow-asset-acceptance-receipt.mjs";
import { createNeonWorkflowWorker } from "./neon-workflow-worker.mjs";
import { createNeonWorkflowNodeExecutor, getNeonWorkflowNodeCapabilities } from "./neon-workflow-node-executor.mjs";
import { createNeonVideoTransformationComposition } from "./neon-video-transformation-composition.mjs";

/**
 * Compose the isolated Neon adapters without changing the active Supabase
 * runtime. Construction is opt-in and performs no database or storage I/O.
 * Call checkReadiness explicitly when an operator is ready to probe staging.
 */
export async function createNeonStagingRuntime({
  env = process.env,
  fetchImpl = globalThis.fetch,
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
  workflowQuoteService = null,
  workflowQuoteNode = null,
  workflowProductionPolicyResolver = null,
  workflowRequireProductionPolicy = env.NEON_WORKFLOW_REQUIRE_PRODUCTION_POLICY === "true",
  workflowProviderRateCardResolver = null,
  workflowDescribeProviderNode = null,
  workflowProviderRateCardMaxAgeDays = 30,
  workflowQuoteTtlMinutes = 30,
  workflowAuthorizeProjectWrite = null,
  workflowAuthorizeProjectRead = null,
  workflowAuthorizeProjectApproval = null,
  workflowAudit = null,
  workflowWorkspaceContext = null,
  workflowSettlementResolver = null,
  workflowProviderEvidenceResolver = null,
  workflowAssetUploadUrlTtlSeconds = 300,
  workflowAssetDownloadUrlTtlSeconds = 300,
  workflowAssetAcceptanceReceipt = env.NEON_WORKFLOW_ASSET_ACCEPTANCE_RECEIPT || null,
  workflowWorkerProcessOptions = {},
  workflowAssetCleanupWorkerProcessOptions = {},
  transformationProvider = null,
  createTransformationDependencies = null,
  transformationWorkerId = null,
  transformationWorkerProcessOptions = {}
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
  if (workflowQuoteService !== null && typeof workflowQuoteService !== "function") throw new Error("Workflow quote service must be a function.");
  if (workflowProductionPolicyResolver !== null && typeof workflowProductionPolicyResolver !== "function") throw new Error("Workflow production-policy resolver must be a function.");
  if (typeof workflowRequireProductionPolicy !== "boolean") throw new Error("Workflow production-policy requirement flag must be boolean.");
  if (workflowRequireProductionPolicy && workflowProductionPolicyResolver === null) throw new Error("NEON_WORKFLOW_REQUIRE_PRODUCTION_POLICY=true requires an exact published-policy resolver.");
  if (workflowProductionPolicyResolver !== null && workflowQuoteService !== null) throw new Error("Production policy enforcement must wrap the trusted quote-node adapter; custom quote services cannot bypass the policy guard.");

  if (workflowQuoteNode !== null && typeof workflowQuoteNode !== "function") throw new Error("Workflow quote node estimator must be a function.");
  if (workflowProviderRateCardResolver !== null && typeof workflowProviderRateCardResolver !== "function") throw new Error("Workflow provider rate-card resolver must be a function.");
  if (workflowDescribeProviderNode !== null && typeof workflowDescribeProviderNode !== "function") throw new Error("Workflow provider-node descriptor must be a function.");
  if ((workflowProviderRateCardResolver === null) !== (workflowDescribeProviderNode === null)) throw new Error("Workflow provider rate-card resolution requires both a rate-card resolver and a provider-node descriptor.");
  if (workflowQuoteService !== null && (workflowQuoteNode !== null || workflowProviderRateCardResolver !== null)) throw new Error("Configure either a complete workflow quote service or a quote-node estimator integration, not both.");
  if (workflowQuoteNode !== null && workflowProviderRateCardResolver !== null) throw new Error("Configure either a custom workflow quote-node estimator or the verified provider rate-card integration, not both.");
  if ((workflowQuoteNode !== null || workflowProviderRateCardResolver !== null) && typeof quoteCustomerCredits !== "function") throw new Error("Workflow quote-node estimators require the server-side customer-credit policy.");
  if (workflowAuthorizeProjectWrite !== null && typeof workflowAuthorizeProjectWrite !== "function") throw new Error("Workflow project authorization must be a function.");
  if (workflowAuthorizeProjectRead !== null && typeof workflowAuthorizeProjectRead !== "function") throw new Error("Workflow project read authorization must be a function.");
  if (workflowAuthorizeProjectApproval !== null && typeof workflowAuthorizeProjectApproval !== "function") throw new Error("Workflow project approval authorization must be a function.");
  if (workflowAudit !== null && typeof workflowAudit !== "function") throw new Error("Workflow audit service must be a function.");
  if (workflowWorkspaceContext !== null && typeof workflowWorkspaceContext !== "function") throw new Error("Supabase workspace context must be a function.");
  if (workflowSettlementResolver !== null && typeof workflowSettlementResolver !== "function") throw new Error("Workflow settlement resolver must be a function.");
  if (workflowProviderEvidenceResolver !== null && typeof workflowProviderEvidenceResolver !== "function") throw new Error("Workflow provider-evidence resolver must be a function.");
  if (workflowSettlementResolver !== null && workflowProviderEvidenceResolver !== null) throw new Error("Configure either a complete workflow settlement resolver or the verified provider-evidence resolver, not both.");
  if (workflowProviderEvidenceResolver !== null && typeof quoteCustomerCredits !== "function") throw new Error("Provider-evidence settlement requires the shared server-side customer-credit policy.");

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
    const workflowAssetAcceptance = validateNeonWorkflowAssetAcceptanceReceipt({
      value: workflowAssetAcceptanceReceipt,
      endpoint: storage?.endpoint,
      bucket: storage?.bucket,
      corsOrigin: env.NEON_STORAGE_CORS_ORIGIN
    });
    const workflowAssetBrowserCorsVerified = workflowAssetAcceptance.corsPreflightVerified;
    const workflowAssetConditionalPutVerified = workflowAssetAcceptance.conditionalPutVerified;
    const queue = createNeonPostgresQueue({ pool });
    const submissions = createNeonVideoSubmissionLedger({ pool });
    const financials = createNeonVideoFinancials({ pool });
    const videoEnqueue = createNeonVideoEnqueue({ pool });
    const workflowExecutions = createNeonWorkflowExecutionRepository({ pool });
    const workflowAssets = createNeonWorkflowAssetRepository({ pool, storage });
    const workflowProviderOperationRepository = createNeonWorkflowProviderOperationRepository({ pool });
    const workflowDubbingRepository = createNeonWorkflowDubbingRepository({ pool });
    const videoTransformationComposition = await createNeonVideoTransformationComposition({
      env: transformationProvider ? env : { ...env, NEON_VIDEO_TRANSFORMATION_WORKER_ENABLED: "false" },
      pool, storage, queue, workflowAssets, financials, quoteCustomerCredits,
      provider: transformationProvider, workerId: transformationWorkerId || (workerId ? workerId + "-transform" : null),
      fetchImpl, createDependencies: createTransformationDependencies || undefined,
      processOptions: transformationWorkerProcessOptions
    });
    const workflowAssetCleanupWorker = expectedDatabaseRole === "executive_visuals_worker_login" && storage && typeof storage.remove === "function"
      ? createNeonWorkflowAssetCleanupWorker({repository:workflowAssets,storage})
      : null;
    const workflowAssetCleanupWorkerProcess = workflowAssetCleanupWorker
      ? createCloudVideoWorkerProcess({
          idlePollMs:workflowAssetCleanupWorkerProcessOptions.idlePollMs||60000,
          activePollMs:workflowAssetCleanupWorkerProcessOptions.activePollMs||500,
          recoveryIntervalMs:workflowAssetCleanupWorkerProcessOptions.recoveryIntervalMs||60000,
          recoveryLimit:workflowAssetCleanupWorkerProcessOptions.recoveryLimit||100,
          worker:workflowAssetCleanupWorker
        })
      : null;
    const workflowAssetUploads = storage && typeof workflowAuthorizeProjectWrite === "function"
      ? createNeonWorkflowAssetUploadService({
          assets:workflowAssets,storage,
          authorizeProjectWrite:workflowAuthorizeProjectWrite,
          authorizeProjectRead:workflowAuthorizeProjectRead||workflowAuthorizeProjectWrite,
          assertUploadReady:async()=> (await checkReadiness()).workflowExecution?.assetUploadReady===true,
          assertDownloadReady:async()=> (await checkReadiness()).workflowExecution?.assetDownloadReady===true,
          uploadUrlTtlSeconds:workflowAssetUploadUrlTtlSeconds,
          downloadUrlTtlSeconds:workflowAssetDownloadUrlTtlSeconds
        })
      : null;
    const workflowProviderCostEstimator = workflowProviderRateCardResolver
      ? createNeonWorkflowProviderCostEstimator({
          describeNode:workflowDescribeProviderNode,
          resolveRateCard:workflowProviderRateCardResolver,
          maxSourceAgeDays:workflowProviderRateCardMaxAgeDays
        })
      : null;
    const rawWorkflowQuoteNode = workflowQuoteNode || workflowProviderCostEstimator;
    if (workflowProductionPolicyResolver !== null && typeof rawWorkflowQuoteNode !== "function") {
      throw new Error("Production policy enforcement requires a trusted workflow quote-node estimator.");
    }
    const resolvedWorkflowQuoteNode = workflowProductionPolicyResolver !== null
      ? createNeonWorkflowProductionPolicyQuoteGuard({
          quoteNode:rawWorkflowQuoteNode,
          resolvePublishedPolicy:workflowProductionPolicyResolver,
          financials
        })
      : rawWorkflowQuoteNode;
    const resolvedWorkflowQuoteService = workflowQuoteService || (typeof resolvedWorkflowQuoteNode === "function"
      ? createNeonWorkflowFinancialQuoteService({
          quoteNode:resolvedWorkflowQuoteNode,
          resolveApprovedBudget:workflowExecutions.resolveApprovedBudget,
          creditsForUsd:({currency,amountMicros})=>quoteCustomerCredits({currency,amountMicros}),
          quoteTtlMinutes:workflowQuoteTtlMinutes
        })
      : null);
    const resolvedWorkflowSettlementResolver = workflowSettlementResolver || (workflowProviderEvidenceResolver
      ? createNeonWorkflowProviderCostSettlementResolver({
          resolveProviderEvidence:workflowProviderEvidenceResolver,
          creditsForUsd:({ownerId,projectId,currency,amountMicros})=>quoteCustomerCredits({ownerId,projectId,currency,amountMicros})
        })
      : null);
    const workflowExecutionApplication = typeof resolvedWorkflowQuoteService === "function" && typeof workflowAuthorizeProjectWrite === "function"
      ? createNeonWorkflowExecutionApplication({repository:workflowExecutions,quoteWorkflow:resolvedWorkflowQuoteService,
          authorizeProjectWrite:workflowAuthorizeProjectWrite,
          authorizeProjectRead:workflowAuthorizeProjectRead||workflowAuthorizeProjectWrite,
          authorizeProjectApproval:workflowAuthorizeProjectApproval||workflowAuthorizeProjectWrite,
          audit:workflowAudit||undefined,
          isDispatchReady:async()=> (await checkReadiness()).workflowExecution?.dispatchReady===true})
      : null;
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
      resolvedWorkflowNodeExecutor = createNeonWorkflowNodeExecutor({ assets: workflowAssets, storage, workspaceContext: workflowWorkspaceContext });
    }
    if (workflowWorkerRequested && typeof resolvedWorkflowNodeExecutor !== "function" && typeof createWorkflowNodeExecutor === "function") {
      resolvedWorkflowNodeExecutor = await createWorkflowNodeExecutor({
        env, queue, repository: workflowExecutions, storage, workerAdapters, workerId, quoteCustomerCredits,
        authorizeJob: workerAuthorizeJob, submissions, financials, customerCredits: financials,
        videoApprovals, batch178Repositories, workflowAssets, workflowExecutions, workflowProviderOperationRepository, workflowDubbingRepository, workflowQuoteService:resolvedWorkflowQuoteService, workflowProviderCostEstimator, workflowAuthorizeProjectWrite, workflowWorkspaceContext, workflowSettlementResolver:resolvedWorkflowSettlementResolver, workflowExecutionApplication
      });
    }
    if (workflowWorkerRequested && (typeof resolvedWorkflowNodeExecutor !== "function" || typeof workerAuthorizeJob !== "function" || typeof workerId !== "string" || !workerId.trim())) {
      throw new Error("Neon workflow worker requires an explicit node executor, project authorization contract and worker identity.");
    }
    const workflowWorker = workflowWorkerRequested && typeof resolvedWorkflowNodeExecutor === "function"
      ? createNeonWorkflowWorker({ workerId, queue, repository: workflowExecutions,
          authorizeJob: workerAuthorizeJob, executeNode: resolvedWorkflowNodeExecutor,
          resolveFinancialSettlement: resolvedWorkflowSettlementResolver,
          leaseSeconds: workflowWorkerProcessOptions.leaseSeconds || 90,
          heartbeatIntervalMs: workflowWorkerProcessOptions.heartbeatIntervalMs || 15000 })
      : null;
    const workflowWorkerProcess = workflowWorker
      ? createCloudVideoWorkerProcess({ ...workerProcessOptions, ...workflowWorkerProcessOptions, worker: workflowWorker })
      : null;
    const elevenLabsWebhookEnabled = env.ELEVENLABS_DUBBING_WEBHOOK_ENABLED === "true" &&
      typeof env.ELEVENLABS_DUBBING_WEBHOOK_SECRET === "string" && env.ELEVENLABS_DUBBING_WEBHOOK_SECRET.length >= 32;
    const elevenLabsWebhookRuntime = elevenLabsWebhookEnabled && resolvedWorkflowNodeExecutor?.audioAdapter?.provider === "elevenlabs"
      ? createNeonWorkflowElevenLabsWebhookRuntime({
          pool, workerId: (String(workerId || "neon-worker").slice(0, 110) + "-elevenlabs-webhook"),
          audioAdapter: resolvedWorkflowNodeExecutor.audioAdapter
        })
      : null;
    const elevenLabsWebhookWorkerProcess = elevenLabsWebhookRuntime
      ? createCloudVideoWorkerProcess({
          idlePollMs: 1000, activePollMs: 250, recoveryIntervalMs: 30000, recoveryLimit: 50,
          worker: elevenLabsWebhookRuntime.worker
        })
      : null;
    let closed = false;
    async function checkReadiness() {
      if (closed) throw new Error("Neon staging runtime is closed.");
      const [queueStatus, financialStatus, enqueueStatus, approvalStatus, storageStatus, batch178Status, workflowExecutionStatus, workflowAssetStatus, workflowProviderOperationStatus, workflowDubbingStatus, elevenLabsWebhookStatus, transformationStatus] = await Promise.all([
        queue.checkReadiness(),
        financials.checkReadiness(),
        videoEnqueue.checkReadiness(),
        videoApprovals ? videoApprovals.approvals.checkReadiness() : Promise.resolve(null),
        storage?.checkReadiness ? storage.checkReadiness() : Promise.resolve(null),
        batch178Repositories ? batch178Repositories.checkReadiness() : Promise.resolve(null),
        workflowExecutions.checkReadiness(),
        workflowAssets.checkReadiness(),
        workflowProviderOperationRepository.checkReadiness(),
        workflowDubbingRepository.checkReadiness(),
        elevenLabsWebhookRuntime ? elevenLabsWebhookRuntime.checkReadiness() : Promise.resolve(null),
        videoTransformationComposition.checkReadiness()
      ]);
      const workflowRuntimeReady = Boolean((workflowWorker && workflowWorkerProcess) || env.NEON_WORKFLOW_WORKER_RELEASE_READY === "true");
      const workflowBlockers = Object.freeze(workflowExecutionStatus.ready !== true
        ? [workflowExecutionStatus.schemaReady === true ? "NEON_WORKFLOW_ROLE_PRIVILEGES_INVALID" : "NEON_WORKFLOW_MIGRATION_NOT_READY"]
        : [
            ...(workflowAssetStatus.ready === true ? [] : ["NEON_WORKFLOW_ASSET_REGISTRY_NOT_READY"]),
            ...(env.CLOUD_WORKFLOWS_POSTGRES_ENABLED === "true" ? [] : ["SQLITE_WORKFLOW_DEFINITIONS_NOT_PORTED"]),
            ...(workflowRuntimeReady ? [] : [env.NEON_WORKFLOW_WORKER_ENABLED !== "true" ? "NEON_WORKFLOW_WORKER_DISABLED" : "NEON_WORKFLOW_NODE_EXECUTOR_NOT_REGISTERED"]),
            ...(typeof workflowWorkspaceContext === "function" ? [] : ["SUPABASE_WORKSPACE_CONTEXT_NOT_CONFIGURED"]),
            ...(workflowExecutionApplication ? [] : ["WORKFLOW_FINANCIAL_QUOTE_SERVICE_NOT_CONFIGURED"]),
            ...(typeof resolvedWorkflowSettlementResolver === "function" ? [] : [
              "WORKFLOW_FINANCIAL_SETTLEMENT_RESOLVER_NOT_CONFIGURED",
              "WORKFLOW_PROVIDER_COST_RECONCILIATION_NOT_CONFIGURED",
              "WORKFLOW_CANCELLATION_FINANCIAL_SETTLEMENT_NOT_CONFIGURED"
            ]),
            ...(env.NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED === "true" ? [] : ["NEON_WORKFLOW_DISPATCH_DISABLED"])
          ]);
      const workflowDispatchReady = env.NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED === "true" &&
        workflowRuntimeReady && workflowBlockers.length === 0;
      const workflowNodeCapabilities = getNeonWorkflowNodeCapabilities({
        assetRegistryReady: workflowAssetStatus.ready === true,
        privateStorageReady: storageStatus?.ready === true,
        workspaceContextReady: typeof workflowWorkspaceContext === "function",
          providerOperationJournalReady: workflowProviderOperationStatus.ready === true,
          dubbingWebhookReady: elevenLabsWebhookStatus?.ready === true,
          dubbingLifecycleRepositoryReady: workflowDubbingStatus.ready === true,
        videoExecutionReady: resolvedWorkflowNodeExecutor?.composition?.video === true,
        imageExecutionReady: resolvedWorkflowNodeExecutor?.composition?.image === true,
        audioExecutionReady: resolvedWorkflowNodeExecutor?.composition?.audio === true,
        videoTranslationExecutionReady: resolvedWorkflowNodeExecutor?.composition?.translation === true,
        audioExecutionBlocker: "WORKFLOW_AUDIO_ADAPTER_NOT_COMPOSED",
        videoExecutionBlocker: "WORKFLOW_VIDEO_PROVIDER_PREFLIGHT_NOT_COMPOSED",
        imageExecutionBlocker: "WORKFLOW_IMAGE_PROVIDER_NOT_CONFIGURED",
        videoTranslationExecutionBlocker: "WORKFLOW_HEYGEN_TRANSLATION_LIFECYCLE_NOT_COMPOSED"
      });
      return Object.freeze({
        backend: "neon-postgres",
        branch: stagingBranchName,
        projectId: stagingIdentity.projectId || null,
        branchId: stagingIdentity.branchId || null,
        endpointId: stagingIdentity.endpointId || null,
        databaseName: stagingIdentity.databaseName || null,
        ready: queueStatus.ready === true && financialStatus.ready === true && enqueueStatus.ready === true &&
          (!storage || storageStatus?.ready === true) &&
          (!videoTransformationComposition.configured || transformationStatus.workerReady === true),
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
          workspaceContextReady: typeof workflowWorkspaceContext === "function",
          videoExecutionReady: resolvedWorkflowNodeExecutor?.composition?.video === true,
          imageExecutionReady: resolvedWorkflowNodeExecutor?.composition?.image === true,
          audioExecutionReady: resolvedWorkflowNodeExecutor?.composition?.audio === true,
          translationExecutionReady: resolvedWorkflowNodeExecutor?.composition?.translation === true,
          providerComposition: Object.freeze({
            video: resolvedWorkflowNodeExecutor?.composition?.video === true,
            image: resolvedWorkflowNodeExecutor?.composition?.image === true,
            audio: resolvedWorkflowNodeExecutor?.composition?.audio === true,
            translation: resolvedWorkflowNodeExecutor?.composition?.translation === true
          }),
          nodeCapabilities: workflowNodeCapabilities,
          assetCleanupReady: Boolean(workflowAssetCleanupWorker && storageStatus?.ready === true && workflowAssetStatus.ready === true && workflowAssetStatus.cleanupWorkerReady === true),
          assetUploadConfigured: Boolean(workflowAssetUploads),
          assetAcceptance: workflowAssetAcceptance,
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
          runtimeReady: workflowRuntimeReady,
          dispatchReady: workflowDispatchReady,
          roleKind: workflowExecutionStatus.roleKind,
          blocker: workflowBlockers[0] || null,
          blockers: workflowBlockers,
          repository: workflowExecutionStatus,
          assets: workflowAssetStatus
        }),
        storage: storageStatus,
        videoTransformations: Object.freeze({ configured: videoTransformationComposition.configured, ...transformationStatus }),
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
      workflowProviderOperationRepository,
      workflowDubbingRepository,
      elevenLabsWebhookRuntime,
      elevenLabsWebhookWorkerProcess,
      createElevenLabsDubbingWebhookReceiver() {
        if (!elevenLabsWebhookRuntime) return null;
        return elevenLabsWebhookRuntime.createReceiver({ secret: env.ELEVENLABS_DUBBING_WEBHOOK_SECRET });
      },
      workflowAssetUploads,
      workflowAssetCleanupWorker,
      videoTransformations: videoTransformationComposition.plans,
      videoTransformationWorker: videoTransformationComposition.worker,
      submitApprovedTransformation: videoTransformationComposition.submitApprovedTransformation,
      workflowQuoteService:resolvedWorkflowQuoteService,
      workflowProviderCostEstimator,
      workflowAuthorizeProjectWrite,
      workflowWorkspaceContext,
      workflowExecutionApplication,
      workflowSettlementResolver:resolvedWorkflowSettlementResolver,
      workflowProviderEvidenceResolver,
      workflowWorker,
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
      async startWorkflowAssetCleanupWorker() {
        if (closed) throw new Error("Neon staging runtime is closed.");
        if (!workflowAssetCleanupWorker || !workflowAssetCleanupWorkerProcess) throw new Error("Neon workflow asset cleanup worker is not configured with private storage.");
        const readiness = await checkReadiness();
        if (readiness.workflowExecution?.assetCleanupReady !== true) {
          throw new Error("Neon workflow asset cleanup cannot start until the cleanup migration, worker RPC privileges and private storage are ready.");
        }
        return workflowAssetCleanupWorkerProcess.start();
      },
      async stopWorkflowAssetCleanupWorker() {
        if (!workflowAssetCleanupWorkerProcess) return Object.freeze({ stopped: true, configured: false });
        return workflowAssetCleanupWorkerProcess.stop();
      },
      async startVideoTransformationWorker() {
        if (closed) throw new Error("Neon staging runtime is closed.");
        return videoTransformationComposition.start();
      },
      async stopVideoTransformationWorker() { return videoTransformationComposition.stop(); },
      async startWorkflowWorker() {
        if (closed) throw new Error("Neon staging runtime is closed.");
        if (!workflowWorker || !workflowWorkerProcess) throw new Error("Neon workflow worker is not configured with a registered node executor.");
        const readiness = await checkReadiness();
        if (readiness.workflowExecution?.runtimeReady !== true || readiness.workflowExecution?.storageReady !== true || readiness.workflowExecution?.assetRegistryReady !== true || readiness.workflowExecution?.dispatchReady !== true) {
          throw new Error("Neon workflow worker cannot start until durable tables, quote admission, provider settlement and the dispatch gate are ready.");
        }
        const started = await workflowWorkerProcess.start();
        if (elevenLabsWebhookWorkerProcess) await elevenLabsWebhookWorkerProcess.start();
        return Object.freeze({ workflow: started, elevenLabsDubbingWebhook: elevenLabsWebhookWorkerProcess ? elevenLabsWebhookWorkerProcess.status() : { configured: false } });
      },
      async stopWorkflowWorker() {
        if (elevenLabsWebhookWorkerProcess) await elevenLabsWebhookWorkerProcess.stop();
        if (!workflowWorkerProcess) return Object.freeze({ stopped: true, configured: false });
        return workflowWorkerProcess.stop();
      },
      async close() {
        if (closed) return;
        closed = true;
        if (workerProcess) await workerProcess.stop();
        await videoTransformationComposition.stop();
        if (workflowWorkerProcess) await workflowWorkerProcess.stop();
        if (elevenLabsWebhookWorkerProcess) await elevenLabsWebhookWorkerProcess.stop();
        if (elevenLabsWebhookRuntime) await elevenLabsWebhookRuntime.close();
        if (workflowAssetCleanupWorkerProcess) await workflowAssetCleanupWorkerProcess.stop();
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
