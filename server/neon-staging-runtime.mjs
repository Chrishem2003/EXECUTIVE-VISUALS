import { resolveNeonStagingIdentity } from "./neon-staging-identity.mjs";
import { createNeonPostgresPool } from "./neon-postgres-pool.mjs";
import { createNeonPostgresQueue } from "./neon-postgres-queue.mjs";
import { createNeonVideoSubmissionLedger } from "./neon-postgres-video-submissions.mjs";
import { createNeonVideoFinancials } from "./neon-postgres-video-financials.mjs";
import { createNeonVideoEnqueue } from "./neon-postgres-video-enqueue.mjs";
import { createNeonVideoGenerationRepositories } from "./neon-postgres-video-approvals.mjs";
import { createNeonObjectStorage } from "./neon-object-storage.mjs";
import { createNeonCloudVideoWorker } from "./neon-cloud-video-worker.mjs";
import { createCloudVideoWorkerProcess } from "./cloud-video-worker-process.mjs";
import { createNeonVideoTransformationRepository } from "./neon-video-transformation-repository.mjs";
import { createNeonVideoTransformationWorker, createTransformationActualCostResolver } from "./neon-video-transformation-worker.mjs";
import { createNeonWorkflowExecutionRepository } from "./neon-workflow-execution-repository.mjs";
import { createNeonWorkflowExecutionApplication } from "./neon-workflow-execution-application.mjs";
import { createNeonWorkflowFinancialQuoteService } from "./neon-workflow-financial-quote-service.mjs";
import { createNeonWorkflowProviderCostEstimator } from "./neon-workflow-provider-cost-estimator.mjs";
import { createNeonWorkflowProviderCostSettlementResolver } from "./neon-workflow-provider-cost-settlement.mjs";
import { createNeonWorkflowAssetRepository } from "./neon-workflow-asset-repository.mjs";
import { createNeonWorkflowAssetUploadService } from "./neon-workflow-asset-upload-service.mjs";
import { createNeonWorkflowWorker } from "./neon-workflow-worker.mjs";
import { createNeonWorkflowNodeExecutor } from "./neon-workflow-node-executor.mjs";
import { createNeonWorkflowVideoNodeAdapter } from "./neon-workflow-video-node-adapter.mjs";
import { createNeonWorkflowImageNodeAdapter } from "./neon-workflow-image-node-adapter.mjs";
import { createNeonWorkflowImageProviderAdapters } from "./neon-workflow-image-provider-adapters.mjs";
import { createNeonWorkflowDubbingRepository } from "./neon-workflow-dubbing-repository.mjs";
import { createNeonWorkflowProviderOperationRepository } from "./neon-workflow-provider-operation-repository.mjs";
import { createNeonWorkflowHeyGenTranslationRepository } from "./neon-workflow-heygen-translation-repository.mjs";
import { createNeonWorkflowHeyGenTranslationWorker } from "./neon-workflow-heygen-translation-worker.mjs";
import { createNeonWorkflowElevenLabsWebhookReceiver, createNeonWorkflowElevenLabsWebhookWorker } from "./neon-workflow-elevenlabs-dubbing-webhooks.mjs";
import { createElevenLabsAudioGateway, createNeonWorkflowElevenLabsAdapter } from "./neon-workflow-elevenlabs-audio-adapter.mjs";
import { createNeonWorkflowVideoQuoteConfiguration } from "./neon-workflow-video-quote-configuration.mjs";
import { createNeonWorkflowFfmpegQuoteConfiguration } from "./neon-workflow-ffmpeg-rate-card.mjs";
import { createNeonGoogleVeoWorkflowAdapter } from "./neon-google-veo-workflow-adapter.mjs";
import { createNeonWorkflowVeoReferenceImageResolver } from "./neon-veo-reference-image-resolver.mjs";

const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);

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
  workerAdapters = null,
  workerAuthorizeJob = null,
  workflowVideoAdapters = null,
  workflowGoogleVeoAdapterOptions = null,
  workflowVideoAuthorizeJob = null,
  workflowImageAdapters = null,
  workflowImageAuthorizeJob = null,
  workflowImageResolveGeminiActualCost = null,
  workflowImageResolveFalActualCost = null,
  workflowImageResolveReferenceImageDataUrl = null,
  workflowVideoCapabilityReady = false,
  workerId = null,
  workerProcessOptions = {},
  workflowNodeExecutor = null,
  createWorkflowNodeExecutor = null,
  workflowMediaAdapter = null,
  createWorkflowMediaAdapter = null,
  workflowQualityAdapter = null,
  createWorkflowQualityAdapter = null,
  workflowTimelineAdapter = null,
  createWorkflowTimelineAdapter = null,
  workflowTimelineWorkspaceContext = null,
  workflowAudioAdapter = null,
  workflowTranslationAdapter = null,
  createWorkflowTranslationAdapter = null,
  workflowTranslationRepository: suppliedWorkflowTranslationRepository = null,
  workflowTranslationWorkerEnabled = false,
  workflowTranslationWorkerId = null,
  workflowTranslationWorkerProcessOptions = {},
  workflowAudioAdapterOptions = null,
  workflowDubbingEnterpriseEntitlement = null,
  workflowDubbingWebhookWorkerEnabled = false,
  workflowDubbingWebhookWorkerId = null,
  workflowDubbingWebhookProcessOptions = {},
  workflowImageAdapter = null,
  workflowWorkspaceContext = null,
  workflowQuoteService = null,
  workflowQuoteNode = null,
  workflowProviderRateCardResolver = null,
  workflowDescribeProviderNode = null,
  workflowProviderRateCardMaxAgeDays = 30,
  workflowQuoteTtlMinutes = 30,
  workflowAuthorizeProjectWrite = null,
  workflowAuthorizeProjectRead = null,
  workflowAuthorizeProjectApproval = null,
  workflowAudit = null,
  workflowSettlementResolver = null,
  workflowProviderEvidenceResolver = null,
  workflowAssetUploadUrlTtlSeconds = 300,
  workflowAssetDownloadUrlTtlSeconds = 300,
  workflowAssetBrowserCorsVerified = env.NEON_WORKFLOW_ASSET_CORS_VERIFIED === "true",
  workflowAssetConditionalPutVerified = env.NEON_WORKFLOW_ASSET_CONDITIONAL_PUT_VERIFIED === "true",
  workflowWorkerProcessOptions = {},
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
  resolveNeonStagingIdentity({ env });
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
    if (workflowWorkspaceContext !== null && typeof workflowWorkspaceContext !== "function") throw new Error("Supabase workflow workspace context must be a function.");
    if (workflowImageAdapters !== null && (!Array.isArray(workflowImageAdapters) || workflowImageAdapters.length < 1)) throw new Error("Workflow image provider adapters must be a non-empty registered array.");
    const audioRemoteEnabled = env.ELEVENLABS_ENABLED === "true" && env.ELEVENLABS_ALLOW_REMOTE === "true";
    const workflowDubbingRepository = workflowAudioAdapter !== null || workflowAudioAdapterOptions || workflowDubbingWebhookWorkerEnabled === true || Boolean(env.ELEVENLABS_DUBBING_WEBHOOK_SECRET) ? createNeonWorkflowDubbingRepository({ pool }) : null;
    let resolvedWorkflowAudioAdapter = workflowAudioAdapter;
    const workflowDubbingWebhookReceiver = workflowDubbingRepository && env.ELEVENLABS_DUBBING_WEBHOOK_SECRET
      ? createNeonWorkflowElevenLabsWebhookReceiver({ secret: env.ELEVENLABS_DUBBING_WEBHOOK_SECRET, repository: workflowDubbingRepository })
      : null;
    let workflowDubbingWebhookWorker = null;
    let workflowDubbingWebhookProcess = null;
    if (workflowTranslationWorkerEnabled !== true && workflowTranslationWorkerEnabled !== false) throw new Error("HeyGen translation worker composition flag must be boolean.");
    if (createWorkflowTranslationAdapter !== null && typeof createWorkflowTranslationAdapter !== "function") throw new Error("HeyGen translation adapter factory must be a function.");
    if (workflowTranslationAdapter !== null && createWorkflowTranslationAdapter !== null) throw new Error("Configure either a prebuilt HeyGen translation adapter or its staging factory, not both.");
    const workflowTranslationRepository = suppliedWorkflowTranslationRepository ||
      (workflowTranslationAdapter || createWorkflowTranslationAdapter || workflowTranslationWorkerEnabled ? createNeonWorkflowHeyGenTranslationRepository({pool}) : null);
    const resolvedWorkflowTranslationAdapter = workflowTranslationAdapter ||
      (typeof createWorkflowTranslationAdapter === "function" ? await createWorkflowTranslationAdapter({env,repository:workflowTranslationRepository}) : null);
    const resolvedWorkflowTranslationWorkerId = workflowTranslationWorkerId || workerId;
    const workflowTranslationAdapterReady = Boolean(resolvedWorkflowTranslationAdapter &&
      resolvedWorkflowTranslationAdapter.provider === "heygen" && resolvedWorkflowTranslationAdapter.supported === true &&
      typeof resolvedWorkflowTranslationAdapter.createTranslation === "function" &&
      typeof resolvedWorkflowTranslationAdapter.completeTranslation === "function" &&
      typeof resolvedWorkflowTranslationAdapter.completeClaimedTranslation === "function" &&
      typeof resolvedWorkflowTranslationAdapter.renewTranslationCompletion === "function");
    if ((workflowTranslationAdapter !== null || createWorkflowTranslationAdapter !== null) && !workflowTranslationAdapterReady) {
      throw new Error("Neon workflow HeyGen translation requires the governed submission adapter and lease-fenced completion lifecycle together.");
    }
    if (workflowTranslationWorkerEnabled === true && (env.HEYGEN_TRANSLATION_WORKER_ENABLED !== "true" ||
      !workflowTranslationAdapterReady || typeof resolvedWorkflowTranslationWorkerId !== "string" || !resolvedWorkflowTranslationWorkerId.trim())) {
      throw new Error("HeyGen translation completion worker requires its explicit worker gate, complete translation lifecycle and worker identity.");
    }
    if (workflowTranslationAdapterReady && (!workflowTranslationRepository ||
      typeof workflowTranslationRepository.registerTask !== "function" ||
      typeof workflowTranslationRepository.getTasksByNode !== "function" ||
      typeof workflowTranslationRepository.claimNextCompletion !== "function" ||
      typeof workflowTranslationRepository.finishCompletion !== "function" ||
      typeof workflowTranslationRepository.finishNodeSettlement !== "function" ||
      typeof workflowTranslationRepository.checkReadiness !== "function")) {
      throw new Error("Neon workflow HeyGen translation requires its durable PostgreSQL task repository.");
    }
    if (workflowTranslationAdapterReady && (env.HEYGEN_TRANSLATION_ENABLED !== "true" || env.HEYGEN_TRANSLATION_ALLOW_REMOTE !== "true")) {
      throw new Error("Neon workflow HeyGen translation requires both independent provider and remote-execution gates.");
    }
    const workflowTranslationWorker = workflowTranslationWorkerEnabled === true
      ? createNeonWorkflowHeyGenTranslationWorker({workerId:resolvedWorkflowTranslationWorkerId,
        repository:workflowTranslationRepository,lifecycle:resolvedWorkflowTranslationAdapter,
        ...workflowTranslationWorkerProcessOptions})
      : null;
    const workflowTranslationWorkerProcess = workflowTranslationWorker
      ? createCloudVideoWorkerProcess({...workerProcessOptions,...workflowTranslationWorkerProcessOptions,eventPrefix:"workflow.translation.worker",worker:workflowTranslationWorker})
      : null;
    if (workflowQuoteService !== null && typeof workflowQuoteService !== "function") throw new Error("Workflow quote service must be a function.");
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
    if (workflowSettlementResolver !== null && typeof workflowSettlementResolver !== "function") throw new Error("Workflow settlement resolver must be a function.");
    if (workflowProviderEvidenceResolver !== null && typeof workflowProviderEvidenceResolver !== "function") throw new Error("Workflow provider-evidence resolver must be a function.");
    if (workflowSettlementResolver !== null && workflowProviderEvidenceResolver !== null) throw new Error("Configure either a complete workflow settlement resolver or the verified provider-evidence resolver, not both.");
    if (workflowProviderEvidenceResolver !== null && typeof quoteCustomerCredits !== "function") throw new Error("Provider-evidence settlement requires the shared server-side customer-credit policy.");
    const workflowExecutions = createNeonWorkflowExecutionRepository({ pool });
    const workflowAssets = createNeonWorkflowAssetRepository({ pool, storage });
    const workflowProviderOperations = createNeonWorkflowProviderOperationRepository({ pool });
    if (createWorkflowMediaAdapter !== null && typeof createWorkflowMediaAdapter !== "function") throw new Error("Workflow media adapter factory must be a function.");
    if (workflowMediaAdapter !== null && createWorkflowMediaAdapter !== null) throw new Error("Configure either a prebuilt workflow media adapter or its staging factory, not both.");
    const resolvedWorkflowMediaAdapter = workflowMediaAdapter || (typeof createWorkflowMediaAdapter === "function"
      ? await createWorkflowMediaAdapter({env,assets:workflowAssets,storage,executions:workflowExecutions,providerOperations:workflowProviderOperations,authorizeJob:workerAuthorizeJob}) : null);
    if (resolvedWorkflowMediaAdapter !== null && (resolvedWorkflowMediaAdapter.provider !== "ffmpeg" || resolvedWorkflowMediaAdapter.supported !== true || typeof resolvedWorkflowMediaAdapter.execute !== "function" || !Array.isArray(resolvedWorkflowMediaAdapter.supportedKinds))) throw new Error("Neon workflow media adapter must be a verified FFmpeg adapter with durable compute settlement.");
    if (createWorkflowQualityAdapter !== null && typeof createWorkflowQualityAdapter !== "function") throw new Error("Workflow quality adapter factory must be a function.");
    if (workflowQualityAdapter !== null && createWorkflowQualityAdapter !== null) throw new Error("Configure either a prebuilt workflow quality adapter or its staging factory, not both.");
    const resolvedWorkflowQualityAdapter = workflowQualityAdapter || (typeof createWorkflowQualityAdapter === "function"
      ? await createWorkflowQualityAdapter({env,assets:workflowAssets,storage,executions:workflowExecutions,providerOperations:workflowProviderOperations,authorizeJob:workerAuthorizeJob}) : null);
    if (resolvedWorkflowQualityAdapter !== null && (resolvedWorkflowQualityAdapter.provider !== "ffmpeg" || resolvedWorkflowQualityAdapter.supported !== true || typeof resolvedWorkflowQualityAdapter.execute !== "function" || !resolvedWorkflowQualityAdapter.supportedKinds?.includes("quality-check"))) throw new Error("Neon workflow quality adapter must be a verified FFmpeg inspection adapter with durable compute settlement.");
    if (createWorkflowTimelineAdapter !== null && typeof createWorkflowTimelineAdapter !== "function") throw new Error("Workflow timeline adapter factory must be a function.");
    if (workflowTimelineAdapter !== null && createWorkflowTimelineAdapter !== null) throw new Error("Configure either a prebuilt workflow timeline adapter or its staging factory, not both.");
    const resolvedWorkflowTimelineAdapter = workflowTimelineAdapter || (typeof createWorkflowTimelineAdapter === "function"
      ? await createWorkflowTimelineAdapter({env,assets:workflowAssets,storage,executions:workflowExecutions,providerOperations:workflowProviderOperations,customerCredits:financials,quoteCustomerCredits,timelineWorkspaceContext:workflowTimelineWorkspaceContext,authorizeJob:workerAuthorizeJob,workerId,fetchImpl}) : null);
    if (resolvedWorkflowTimelineAdapter !== null && (resolvedWorkflowTimelineAdapter.provider !== "ffmpeg" || resolvedWorkflowTimelineAdapter.supported !== true || typeof resolvedWorkflowTimelineAdapter.execute !== "function" || !resolvedWorkflowTimelineAdapter.supportedKinds?.includes("timeline"))) throw new Error("Neon workflow timeline adapter must be a verified FFmpeg renderer with durable compute settlement.");
    if (!resolvedWorkflowAudioAdapter && workflowAudioAdapterOptions && audioRemoteEnabled) {
      const audioOptions = typeof workflowAudioAdapterOptions === "function"
        ? await workflowAudioAdapterOptions({ env, fetchImpl, storage, workflowAssets, workflowExecutions, workflowProviderOperations, workflowDubbingRepository, authorizeJob: workerAuthorizeJob })
        : { ...workflowAudioAdapterOptions };
      if (audioOptions) {
      // Compose existing quote/credit/provider-budget callbacks with the
      // durable provider-operation journal. Dubbing additionally retains its
      // dedicated webhook/task ledger for asynchronous completion.
      const suppliedBeginOperation = audioOptions.beginOperation;
      const suppliedMarkSubmitting = audioOptions.markSubmitting;
      const suppliedRecordSubmission = audioOptions.recordSubmission;
      const suppliedSettleOperation = audioOptions.settleOperation;
      if (typeof suppliedBeginOperation === "function" &&
          typeof suppliedMarkSubmitting === "function" &&
          typeof suppliedRecordSubmission === "function" &&
          typeof suppliedSettleOperation === "function") {
        audioOptions.beginOperation = async input => {
          const governed = await suppliedBeginOperation(input);

          if (!governed || !["new", "completed"].includes(governed.state)) return governed;
          const journal = await workflowProviderOperations.beginOperation({
            runId: input.runId, jobId: input.jobId, ownerId: input.ownerId, projectId: input.projectId,
            nodeId: input.nodeId, provider: input.provider, model: input.model, operation: input.operation,
            idempotencyKey: input.idempotencyKey, requestHash: input.requestHash, maximumUsd: input.maximumUsd, rateCardSnapshot: input.rateCardSnapshot
          });
          if (journal.state === "completed") return journal;
          if (governed.state === "completed") {
            throw new Error("ELEVENLABS_PROVIDER_OPERATION_JOURNAL_NOT_COMPLETED");
          }
          return journal;
        };
        audioOptions.markSubmitting = async input => {
          const governed = await suppliedMarkSubmitting(input);
          if (governed?.recorded !== true) return governed;
          const journal = await workflowProviderOperations.getOperation({
            runId: input.runId, nodeId: input.nodeId, ownerId: input.ownerId, projectId: input.projectId,
            provider: input.provider, operation: input.operation
          });
          if (!journal) return { recorded: false };
          return workflowProviderOperations.markSubmitting({
            operationId: journal.id, ownerId: input.ownerId, projectId: input.projectId, requestHash: input.requestHash
          });
        };
        audioOptions.recordSubmission = async input => {
          const governed = await suppliedRecordSubmission(input);
          if (governed?.recorded !== true || String(input.operation || "").startsWith("dubbing")) return governed;
          const journal = await workflowProviderOperations.getOperation({
            runId: input.runId, nodeId: input.nodeId, ownerId: input.ownerId, projectId: input.projectId,
            provider: input.provider, operation: input.operation
          });
          if (!journal) return { recorded: false };
          const recorded = await workflowProviderOperations.recordSubmission({
            operationId: journal.id, ownerId: input.ownerId, projectId: input.projectId,
            providerRequestId: input.providerRequestId || null, usage: input.usage
          });
          return recorded.recorded ? governed : recorded;
        };
        audioOptions.settleOperation = async input => {
          const governed = await suppliedSettleOperation(input);
          if (governed?.settled !== true) return governed;
          const journal = await workflowProviderOperations.getOperation({
            runId: input.run?.id, nodeId: input.node?.id, ownerId: input.ownerId, projectId: input.projectId,
            provider: input.provider, operation: input.operation
          });
          if (!journal) return { settled: false };
          const completed = await workflowProviderOperations.completeOperation({
            operationId: journal.id, ownerId: input.ownerId, projectId: input.projectId,
            result: {
              provider: input.provider, model: input.model, operation: input.operation,
              assetId: input.assetId, mediaType: input.mediaType, usage: input.usage || journal.usage,
              actualAmount: input.actualAmount, currency: input.currency,
              providerTaskId: input.providerTaskId || journal.providerRequestId || input.evidenceId,
              evidenceId: input.evidenceId, evidenceReference: input.evidenceReference,
              evidenceType: "provider_task_receipt", submissionState: "completed"
            }
          });
          return completed.settled ? governed : { settled: false };
        };
      }
      const suppliedMarkReconciliationRequired = audioOptions.markReconciliationRequired;
      audioOptions.markReconciliationRequired = async input => {
        const supplied = typeof suppliedMarkReconciliationRequired === "function"
          ? await suppliedMarkReconciliationRequired(input) : { recorded: true };
        if (supplied?.recorded !== true || input.operation === "dubbing") return supplied;
        const journal = await workflowProviderOperations.getOperation({
          runId: input.runId, nodeId: input.nodeId, ownerId: input.ownerId, projectId: input.projectId,
          provider: input.provider, operation: input.operation
        });
        if (!journal) return { recorded: false };
        return workflowProviderOperations.markReconciliationRequired({
          operationId: journal.id, ownerId: input.ownerId, projectId: input.projectId,
          errorCode: input.errorCode || "PROVIDER_OPERATION_AMBIGUOUS"
        });
      };
      const lifecycle = { ...(audioOptions.dubbingLifecycleOptions || {}) };
      if (!audioOptions.recordDubbingTask) audioOptions.recordDubbingTask = workflowDubbingRepository.registerTask;
      if (!audioOptions.resolveDubbingProject) audioOptions.resolveDubbingProject = workflowDubbingRepository.getDubbingTask;
      const suppliedRecordDubbingTask = audioOptions.recordDubbingTask;
      audioOptions.recordDubbingTask = async input => {
        const journal = await workflowProviderOperations.getOperation({
          runId: input.runId, nodeId: input.nodeId, ownerId: input.ownerId, projectId: input.projectId,
          provider: "elevenlabs", operation: input.operation || "dubbing"
        });
        if (!journal) return { recorded: false };
        const sourceAudioSeconds = Number(input.sourceAudioSeconds);
        if (!Number.isFinite(sourceAudioSeconds) || sourceAudioSeconds < 0.5 || sourceAudioSeconds > 10800) {
          throw new Error("ELEVENLABS_DUBBING_USAGE_INVALID");
        }
        const billableAudioSeconds = input.operation === "dubbing.language.regenerate"
          ? Number(input.billableAudioSeconds) : sourceAudioSeconds;
        if (!Number.isFinite(billableAudioSeconds) || billableAudioSeconds < 0 || billableAudioSeconds > sourceAudioSeconds) {
          throw new Error("ELEVENLABS_DUBBING_BILLABLE_USAGE_INVALID");
        }
        const recorded = await workflowProviderOperations.recordSubmission({
          operationId: journal.id, ownerId: input.ownerId, projectId: input.projectId,
          providerRequestId: input.operation === "dubbing.language.regenerate" ? String(input.providerProjectId || "") + ":" + String(input.providerLanguageId || "") + ":regeneration:" + String(input.runId || "") + ":" + String(input.nodeId || "") : String(input.providerProjectId || "") + ":" + String(input.providerLanguageId || ""),
          usage: { audioMinutes: Number((billableAudioSeconds / 60).toFixed(6)) }
        });
        if (!recorded.recorded) return recorded;
        return suppliedRecordDubbingTask(input);
      };
      if (!audioOptions.getExistingDubbingTask) audioOptions.getExistingDubbingTask = workflowDubbingRepository.getDubbingTaskByNode;
      if (!audioOptions.getDubbingTask) audioOptions.getDubbingTask = workflowDubbingRepository.getDubbingTask;
      if (!audioOptions.hasDubbingEnterpriseEntitlement) audioOptions.hasDubbingEnterpriseEntitlement = async input => {
        if (typeof workflowDubbingEnterpriseEntitlement !== "function") return false;
        return await workflowDubbingEnterpriseEntitlement({ ownerId: input.ownerId, projectScopeId: input.projectScopeId, feature: input.feature }) === true;
      };
      if (!lifecycle.getDubbingTask) lifecycle.getDubbingTask = workflowDubbingRepository.getDubbingTask;
      if (!lifecycle.claimDubbingCompletion) lifecycle.claimDubbingCompletion = workflowDubbingRepository.claimDubbingCompletion;
      if (!lifecycle.renewDubbingLease) lifecycle.renewDubbingLease = workflowDubbingRepository.renewDubbingLease;
      if (!lifecycle.checkpointDubbingOutput) lifecycle.checkpointDubbingOutput = workflowDubbingRepository.checkpointDubbingOutput;
      if (!lifecycle.markDubbingState) lifecycle.markDubbingState = workflowDubbingRepository.markDubbingState;
      if (!lifecycle.resolveActualCost) lifecycle.resolveActualCost = audioOptions.resolveActualCost;
      if (!lifecycle.settleOperation) lifecycle.settleOperation = audioOptions.settleOperation;
      if (!lifecycle.publishDubbingAudio && typeof audioOptions.publishAudioAsset === "function") {
        lifecycle.publishDubbingAudio = input => audioOptions.publishAudioAsset({
          ownerId: input.ownerId, projectId: input.projectScopeId, jobId: input.jobId, runId: input.runId, nodeId: input.nodeId,
          buffer: input.buffer, mediaType: input.mediaType, extension: input.extension, idempotencyKey: input.idempotencyKey, metadata: input.metadata
        });
      }
      if (!lifecycle.publishDubbingSubtitles && typeof audioOptions.publishDubbingSubtitles === "function") {
        lifecycle.publishDubbingSubtitles = input => audioOptions.publishDubbingSubtitles({
          ownerId: input.ownerId, projectId: input.projectScopeId, jobId: input.jobId, runId: input.runId, nodeId: input.nodeId,
          text: input.text, mediaType: input.mediaType, extension: input.extension, metadata: input.metadata
        });
      }
      if (!lifecycle.publishDubbingSubtitles && typeof audioOptions.publishAudioAsset === "function") {
        lifecycle.publishDubbingSubtitles = input => audioOptions.publishAudioAsset({
          ownerId: input.ownerId, projectId: input.projectScopeId, jobId: input.jobId, runId: input.runId, nodeId: input.nodeId,
          buffer: Buffer.from(input.text, "utf8"), mediaType: input.mediaType, extension: input.extension, idempotencyKey: input.idempotencyKey, metadata: input.metadata
        });
      }
      audioOptions.dubbingLifecycleOptions = lifecycle;
      resolvedWorkflowAudioAdapter = createNeonWorkflowElevenLabsAdapter({ ...audioOptions, gateway: audioOptions.gateway || createElevenLabsAudioGateway({ env, fetchImpl }) });
      }
    }

    const workflowAudioAdapterReady = Boolean(resolvedWorkflowAudioAdapter &&
      resolvedWorkflowAudioAdapter.provider === "elevenlabs" &&
      typeof resolvedWorkflowAudioAdapter.generateSpeech === "function" &&
      typeof resolvedWorkflowAudioAdapter.generateSoundEffect === "function" &&
      typeof resolvedWorkflowAudioAdapter.createDubbing === "function");
    if (workflowDubbingEnterpriseEntitlement !== null && typeof workflowDubbingEnterpriseEntitlement !== "function") throw new Error("Dubbing Enterprise entitlement resolver must be a server-side function.");
    if (workflowAudioAdapter !== null && !workflowAudioAdapterReady) {
      throw new Error("Neon workflow audio requires a complete governed ElevenLabs adapter with speech, sound-effect and dubbing operations.");
    }
    const resolvedDubbingWebhookWorkerId = workflowDubbingWebhookWorkerId || workerId;
    if (workflowDubbingWebhookWorkerEnabled === true && (!workflowDubbingRepository || !resolvedWorkflowAudioAdapter || typeof resolvedWorkflowAudioAdapter.completeDubbing !== "function" || typeof resolvedDubbingWebhookWorkerId !== "string" || !resolvedDubbingWebhookWorkerId.trim())) {
      throw new Error("ElevenLabs dubbing webhook worker requires the durable task repository, complete governed audio adapter and worker identity.");
    }
    if (workflowDubbingWebhookWorkerEnabled === true && (!workflowDubbingWebhookReceiver || !String(env.ELEVENLABS_DUBBING_WEBHOOK_IDS || "").trim())) {
      throw new Error("ElevenLabs dubbing webhook worker requires a configured webhook signing secret and at least one workspace webhook ID.");
    }
    workflowDubbingWebhookWorker = workflowDubbingWebhookWorkerEnabled === true
      ? createNeonWorkflowElevenLabsWebhookWorker({ workerId: resolvedDubbingWebhookWorkerId, repository: workflowDubbingRepository, audioAdapter: resolvedWorkflowAudioAdapter, ...workflowDubbingWebhookProcessOptions })
      : null;
    workflowDubbingWebhookProcess = workflowDubbingWebhookWorker
      ? createCloudVideoWorkerProcess({ ...workerProcessOptions, ...workflowDubbingWebhookProcessOptions, eventPrefix: "workflow.dubbing-webhook.worker", worker: workflowDubbingWebhookWorker })
      : null;

    const imageNodeAuthorize = typeof workflowImageAuthorizeJob === "function" ? workflowImageAuthorizeJob : workerAuthorizeJob;
    const imageNodeWorkerEnabled = env.NEON_WORKFLOW_WORKER_ENABLED === "true" || env.NEON_WORKFLOW_WORKER_RELEASE_READY === "true";
    const imageRemoteEnabled = env.IMAGE_GATEWAY_ENABLED === "true" && env.IMAGE_GATEWAY_ALLOW_REMOTE === "true";
    if ((workflowImageAdapter !== null || workflowImageAdapters !== null) && !imageRemoteEnabled) {
      throw new Error("Neon workflow image provider adapters require IMAGE_GATEWAY_ENABLED and IMAGE_GATEWAY_ALLOW_REMOTE to be explicitly enabled.");
    }
    const composedImageAdapters = Array.isArray(workflowImageAdapters) ? workflowImageAdapters :
      (imageNodeWorkerEnabled && imageRemoteEnabled && storage ? createNeonWorkflowImageProviderAdapters({
        env, resolveGeminiActualCost: workflowImageResolveGeminiActualCost,
        resolveFalActualCost: workflowImageResolveFalActualCost,
        resolveReferenceImageDataUrl: workflowImageResolveReferenceImageDataUrl
      }) : []);
    const workflowImageAdapterCandidate = workflowImageAdapter || (imageNodeWorkerEnabled && composedImageAdapters.length > 0 && typeof imageNodeAuthorize === "function"
      ? createNeonWorkflowImageNodeAdapter({ adapters: composedImageAdapters, assets: workflowAssets, storage, authorizeJob: imageNodeAuthorize }) : null);
    const resolvedWorkflowImageAdapter = workflowImageAdapterCandidate?.supported === true && typeof workflowImageAdapterCandidate.execute === "function" ? workflowImageAdapterCandidate : null;
    const workflowImageAdapterReady = Boolean(resolvedWorkflowImageAdapter);
    if (workflowImageAdapter !== null && !workflowImageAdapterReady) throw new Error("Neon workflow image requires a verified governed image adapter.");
    const workflowAssetUploads = storage && typeof workflowAuthorizeProjectWrite === "function"
      ? createNeonWorkflowAssetUploadService({
          assets: workflowAssets, storage,
          authorizeProjectWrite: workflowAuthorizeProjectWrite,
          authorizeProjectRead: workflowAuthorizeProjectRead || workflowAuthorizeProjectWrite,
          assertUploadReady: async () => (await checkReadiness()).workflowExecution?.assetUploadReady === true,
          assertDownloadReady: async () => (await checkReadiness()).workflowExecution?.assetDownloadReady === true,
          uploadUrlTtlSeconds: workflowAssetUploadUrlTtlSeconds,
          downloadUrlTtlSeconds: workflowAssetDownloadUrlTtlSeconds
        })
      : null;
    let workflowVideoQuoteConfiguration = null;
    let workflowVideoQuoteConfigurationError = null;
    let workflowFfmpegQuoteConfiguration = null;
    let workflowFfmpegQuoteConfigurationError = null;
    try { workflowVideoQuoteConfiguration = createNeonWorkflowVideoQuoteConfiguration({ env }); }
    catch (error) { workflowVideoQuoteConfigurationError = String(error?.code || "WORKFLOW_RATE_CARD_CONFIG_INVALID"); }
    try { workflowFfmpegQuoteConfiguration = createNeonWorkflowFfmpegQuoteConfiguration({ env }); }
    catch (error) { workflowFfmpegQuoteConfigurationError = String(error?.code || "WORKFLOW_FFMPEG_RATE_CARD_CONFIG_INVALID"); }
    const defaultQuoteConfigurations=[workflowVideoQuoteConfiguration,workflowFfmpegQuoteConfiguration].filter(Boolean);
    const compositeRateCardResolver=defaultQuoteConfigurations.length?async input=>{
      for(const configuration of defaultQuoteConfigurations){
        const card=await configuration.resolveRateCard(input);
        if(card)return card;
      }
      return null;
    }:null;
    const compositeNodeDescriptor=defaultQuoteConfigurations.length?async input=>{
      for(const configuration of defaultQuoteConfigurations){
        const estimate=await configuration.describeNode(input);
        if(estimate)return estimate;
      }
      return null;
    }:null;
    const resolvedWorkflowProviderRateCardResolver = workflowProviderRateCardResolver || compositeRateCardResolver;
    const resolvedWorkflowDescribeProviderNode = workflowDescribeProviderNode || compositeNodeDescriptor;
    const workflowProviderCostEstimator = resolvedWorkflowProviderRateCardResolver && resolvedWorkflowDescribeProviderNode
      ? createNeonWorkflowProviderCostEstimator({
          describeNode: resolvedWorkflowDescribeProviderNode,
          resolveRateCard: resolvedWorkflowProviderRateCardResolver,
          maxSourceAgeDays: workflowProviderRateCardMaxAgeDays
        })
      : null;
    const resolvedWorkflowQuoteNode = workflowQuoteNode || workflowProviderCostEstimator;
    const resolvedWorkflowQuoteService = workflowQuoteService || (typeof resolvedWorkflowQuoteNode === "function"
      ? createNeonWorkflowFinancialQuoteService({
          quoteNode: resolvedWorkflowQuoteNode,
          resolveApprovedBudget: workflowExecutions.resolveApprovedBudget,
          creditsForUsd: ({ currency, amountMicros }) => quoteCustomerCredits({ currency, amountMicros }),
          quoteTtlMinutes: workflowQuoteTtlMinutes
        })
      : null);
    if (workflowGoogleVeoAdapterOptions !== null && !object(workflowGoogleVeoAdapterOptions)) {
      throw new Error("Google Veo workflow adapter options must be an object when configured.");
    }
    const configuredVideoNodeAdapters = Array.isArray(workflowVideoAdapters) ? workflowVideoAdapters
      : Array.isArray(workerAdapters) ? workerAdapters : [];
    let googleVeoWorkflowComposition = null;
    if (workflowGoogleVeoAdapterOptions !== null) {
      const suppliedReferenceResolver = workflowGoogleVeoAdapterOptions.resolveReferenceImageDataUrl;
      let resolveReferenceImageDataUrl = suppliedReferenceResolver;
      if (typeof resolveReferenceImageDataUrl !== "function" &&
          storage && typeof storage.createSignedUrl === "function" && env.NEON_STORAGE_ENDPOINT) {
        resolveReferenceImageDataUrl = createNeonWorkflowVeoReferenceImageResolver({
          assets: workflowAssets, storage, storageEndpoint: env.NEON_STORAGE_ENDPOINT,
          fetchImpl, maxBytes: 10 * 1024 * 1024, timeoutMs: Math.min(timeoutMs, 10000)
        });
      }
      googleVeoWorkflowComposition = createNeonGoogleVeoWorkflowAdapter({
        env, ...workflowGoogleVeoAdapterOptions, resolveReferenceImageDataUrl
      });
    }
    if (googleVeoWorkflowComposition && configuredVideoNodeAdapters.some(adapter =>
      adapter?.provider === "google-veo" && adapter?.model === googleVeoWorkflowComposition.model)) {
      throw new Error("Google Veo is already registered in workflowVideoAdapters; configure it only once.");
    }
    const videoNodeAdapters = [...configuredVideoNodeAdapters,
      ...(googleVeoWorkflowComposition ? [googleVeoWorkflowComposition.adapter] : [])];
    const videoNodeAuthorize = typeof workflowVideoAuthorizeJob === "function" ? workflowVideoAuthorizeJob : workerAuthorizeJob;
    const videoNodeWorkerId = typeof workerId === "string" && workerId.trim() ? workerId : "neon-workflow-capability-probe";
    const workflowVideoAdapterCandidate = (env.NEON_WORKFLOW_WORKER_ENABLED === "true" ||
      env.NEON_WORKFLOW_WORKER_RELEASE_READY === "true") &&
      Array.isArray(videoNodeAdapters) && videoNodeAdapters.length > 0 && typeof videoNodeAuthorize === "function"
      ? createNeonWorkflowVideoNodeAdapter({ adapters: videoNodeAdapters, authorizeJob: videoNodeAuthorize, workerId: videoNodeWorkerId })
      : null;
    const workflowVideoAdapter = workflowVideoAdapterCandidate?.supported === true ? workflowVideoAdapterCandidate : null;
    const defaultWorkflowProviderEvidenceResolver = (workflowVideoAdapter || workflowVideoCapabilityReady || workflowAudioAdapterReady || resolvedWorkflowTimelineAdapter || workflowFfmpegQuoteConfiguration) ? async ({
      run, reservation, outputs = {}, checkpoints = []
    } = {}) => {
      const checkpoint = checkpoints.find(item => item?.nodeId === reservation?.nodeId);
      let result = outputs[reservation?.nodeId] || checkpoint?.output || null;
      if (reservation?.provider === "ffmpeg" && reservation?.model === "cloud-timeline-renderer" && run?.id) {
        const journal = await workflowProviderOperations.getOperation({
          runId:run.id,nodeId:reservation.nodeId,ownerId:run.ownerId||run.owner_id,
          projectId:run.projectId||run.project_id,provider:"ffmpeg",operation:"timeline_render"
        });
        if (!journal || journal.state === "new") return null;
        if (journal.state !== "completed" || !object(journal.result)) {
          throw Object.assign(new Error("FFmpeg timeline compute is ambiguous and must be reconciled before financial finalization."),
            {code:"WORKFLOW_TIMELINE_COMPUTE_RECONCILIATION_REQUIRED",blocked:true});
        }
        result = journal.result;
      }
      if (reservation?.provider === "elevenlabs" && reservation?.model === "dubbing_v2" && run?.id) {
        let task = null;
        if (workflowDubbingRepository) {
          const readiness = await workflowDubbingRepository.checkReadiness();
          if (readiness.ready !== true) return null;
          task = await workflowDubbingRepository.getDubbingTaskByNode({
            runId: run.id, nodeId: reservation.nodeId, ownerId: run.ownerId || run.owner_id, projectId: run.projectId || run.project_id
          });
        } else if (typeof resolvedWorkflowAudioAdapter?.getExistingDubbingTask === "function") {
          task = await resolvedWorkflowAudioAdapter.getExistingDubbingTask({
            runId: run.id, nodeId: reservation.nodeId, ownerId: run.ownerId || run.owner_id, projectId: run.projectId || run.project_id
          });
        } else {
          return null;
        }
        if (task) {
          if (task.state !== "completed") return null;
          result = {
            provider: "elevenlabs", model: "dubbing_v2", submissionState: "completed",
            providerTaskId: task.providerTaskId, evidenceId: task.evidenceId, evidenceType: task.evidenceType,
            evidenceReference: task.evidenceReference, actualAmount: Number(task.actualAmount), currency: task.currency
          };
        } else if (object(result) && ["submitting","submitted"].includes(result.submissionState)) {
          return null;
        }
      }
      if (object(result) && result.submissionState === "completed" &&
          result.provider === reservation.provider && result.model === reservation.model &&
          typeof result.providerTaskId === "string" && result.providerTaskId.trim() &&
          typeof result.evidenceId === "string" && result.evidenceId.trim() &&
          result.evidenceType === "provider_task_receipt" &&
          result.currency === "USD" && Number.isFinite(Number(result.actualAmount)) &&
          typeof result.evidenceReference === "string" && result.evidenceReference.trim()) {
        return {
          nodeId: reservation.nodeId, provider: result.provider, model: result.model,
          currency: result.currency, actualAmount: Number(result.actualAmount).toFixed(6),
          evidenceType: "provider_task_receipt", evidenceReference: result.evidenceReference,
          evidenceId: result.evidenceId, providerTaskId: result.providerTaskId
        };
      }
      if (checkpoint && !object(checkpoint.output) &&
          ["pending", "skipped", "failed", "blocked"].includes(checkpoint.status)) {
        return {
          nodeId: reservation.nodeId, provider: reservation.provider, model: reservation.model,
          currency: "USD", actualAmount: "0.000000", evidenceType: "verified_no_submission",
          evidenceReference: "workflow:" + run.id + ":" + reservation.nodeId + ":verified-no-submission",
          evidenceId: "workflow-" + run.id + "-" + reservation.nodeId + "-no-submission"
        };
      }
      return null;
    } : null;
    const resolvedWorkflowProviderEvidenceResolver = workflowProviderEvidenceResolver || defaultWorkflowProviderEvidenceResolver;
    const resolvedWorkflowSettlementResolver = workflowSettlementResolver || (resolvedWorkflowProviderEvidenceResolver
      ? createNeonWorkflowProviderCostSettlementResolver({
          resolveProviderEvidence: resolvedWorkflowProviderEvidenceResolver,
          creditsForUsd: ({ ownerId, projectId, currency, amountMicros }) => quoteCustomerCredits({ ownerId, projectId, currency, amountMicros })
        })
      : null);
    const workflowExecutionApplication = typeof workflowAuthorizeProjectWrite === "function"
      ? createNeonWorkflowExecutionApplication({
          repository: workflowExecutions,
          quoteWorkflow: resolvedWorkflowQuoteService,
          authorizeProjectWrite: workflowAuthorizeProjectWrite,
          authorizeProjectRead: workflowAuthorizeProjectRead || workflowAuthorizeProjectWrite,
          authorizeProjectApproval: workflowAuthorizeProjectApproval || workflowAuthorizeProjectWrite,
          audit: workflowAudit || undefined,
          isDispatchReady: async () => (await checkReadiness()).workflowExecution?.dispatchReady === true
        })
      : null;
    const workerRequested = workerAdapters !== null;
    if (workflowVideoCapabilityReady !== true && workflowVideoCapabilityReady !== false) throw new Error("Workflow video capability readiness must be boolean.");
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
    const workflowWorkerRequested = env.NEON_WORKFLOW_WORKER_ENABLED === "true";
    let resolvedWorkflowNodeExecutor = workflowNodeExecutor;
    if (workflowWorkerRequested && typeof resolvedWorkflowNodeExecutor !== "function" && typeof createWorkflowNodeExecutor !== "function") {
      resolvedWorkflowNodeExecutor = createNeonWorkflowNodeExecutor({
        assets: workflowAssets, storage, audioAdapter: resolvedWorkflowAudioAdapter, mediaAdapter: resolvedWorkflowMediaAdapter, qualityAdapter: resolvedWorkflowQualityAdapter, timelineAdapter: resolvedWorkflowTimelineAdapter, videoAdapter: workflowVideoAdapter, translationAdapter: workflowTranslationAdapterReady ? resolvedWorkflowTranslationAdapter : null, imageAdapter: resolvedWorkflowImageAdapter, workspaceContext: workflowWorkspaceContext
      });
    }
    if (workflowWorkerRequested && typeof resolvedWorkflowNodeExecutor !== "function" && typeof createWorkflowNodeExecutor === "function") {
      resolvedWorkflowNodeExecutor = await createWorkflowNodeExecutor({
        env, queue, repository: workflowExecutions, storage, audioAdapter: resolvedWorkflowAudioAdapter, mediaAdapter: resolvedWorkflowMediaAdapter, qualityAdapter: resolvedWorkflowQualityAdapter, timelineAdapter: resolvedWorkflowTimelineAdapter, videoAdapter: workflowVideoAdapter, translationAdapter: workflowTranslationAdapterReady ? resolvedWorkflowTranslationAdapter : null, imageAdapter: resolvedWorkflowImageAdapter,
        workerAdapters, workerId, quoteCustomerCredits, workflowWorkspaceContext,
        authorizeJob: workerAuthorizeJob, submissions, financials, customerCredits: financials,
        videoApprovals, workflowAssets, workflowProviderOperations, workflowDubbingRepository,
        workflowQuoteService: resolvedWorkflowQuoteService,
        workflowProviderCostEstimator, workflowAuthorizeProjectWrite,
        workflowSettlementResolver: resolvedWorkflowSettlementResolver, workflowExecutionApplication
      });
    }
    if (workflowWorkerRequested && (typeof resolvedWorkflowNodeExecutor !== "function" || typeof workerAuthorizeJob !== "function" || typeof workerId !== "string" || !workerId.trim())) {
      throw new Error("Neon workflow worker requires an explicit node executor, project authorization contract and worker identity.");
    }
    const workflowWorker = workflowWorkerRequested && typeof resolvedWorkflowNodeExecutor === "function"
      ? createNeonWorkflowWorker({
          workerId, queue, repository: workflowExecutions, authorizeJob: workerAuthorizeJob,
          executeNode: resolvedWorkflowNodeExecutor, resolveFinancialSettlement: resolvedWorkflowSettlementResolver,
          leaseSeconds: workflowWorkerProcessOptions.leaseSeconds || 90,
          heartbeatIntervalMs: workflowWorkerProcessOptions.heartbeatIntervalMs || 15000
        })
      : null;
    const workflowWorkerProcess = workflowWorker
      ? createCloudVideoWorkerProcess({ ...workerProcessOptions, ...workflowWorkerProcessOptions, eventPrefix: "workflow.worker", worker: workflowWorker })
      : null;
    let closed = false;
    async function checkReadiness() {
      if (closed) throw new Error("Neon staging runtime is closed.");
      const [queueStatus, financialStatus, enqueueStatus, approvalStatus, storageStatus, workflowExecutionStatus, workflowAssetStatus, workflowDubbingStatus, workflowProviderOperationStatus, workflowTranslationStatus, transformationStatus] = await Promise.all([
        queue.checkReadiness(),
        financials.checkReadiness(),
        videoEnqueue.checkReadiness(),
        videoApprovals ? videoApprovals.approvals.checkReadiness() : Promise.resolve(null),
        storage?.checkReadiness ? storage.checkReadiness() : Promise.resolve(null),
        workflowExecutions.checkReadiness(),
        workflowAssets.checkReadiness(),
        workflowDubbingRepository ? workflowDubbingRepository.checkReadiness() : Promise.resolve(null),
        workflowProviderOperations.checkReadiness(),
        workflowTranslationRepository ? workflowTranslationRepository.checkReadiness() : Promise.resolve(null),
        transformationWorkerRequested ? videoTransformations.checkReadiness() : Promise.resolve({ configured: false, ready: false })
      ]);
      const workflowRuntimeReady = Boolean((workflowWorker && workflowWorkerProcess) || env.NEON_WORKFLOW_WORKER_RELEASE_READY === "true");
      const workflowPrivateStorageReady = Boolean(storage && typeof storage.checkReadiness === "function" && storageStatus?.ready === true);
      const workflowMediaExecutionReady = Boolean(resolvedWorkflowMediaAdapter && workflowExecutionStatus.ready === true &&
        workflowAssetStatus.ready === true && workflowPrivateStorageReady && workflowRuntimeReady);
      const workflowMediaExecutionBlocker = workflowMediaExecutionReady ? null :
        !resolvedWorkflowMediaAdapter ? "WORKFLOW_MEDIA_ADAPTER_NOT_REGISTERED" :
        workflowExecutionStatus.ready !== true ? "NEON_WORKFLOW_MIGRATION_NOT_READY" :
        workflowAssetStatus.ready !== true ? "NEON_WORKFLOW_ASSET_REGISTRY_NOT_READY" :
        !workflowPrivateStorageReady ? "NEON_WORKFLOW_PRIVATE_STORAGE_NOT_READY" : "NEON_WORKFLOW_WORKER_NOT_RELEASED";
      const workflowQualityExecutionReady = Boolean(resolvedWorkflowQualityAdapter && workflowExecutionStatus.ready === true &&
        workflowAssetStatus.ready === true && workflowPrivateStorageReady && workflowRuntimeReady);
      const workflowQualityExecutionBlocker = workflowQualityExecutionReady ? null :
        !resolvedWorkflowQualityAdapter ? "WORKFLOW_QUALITY_GATE_ADAPTER_NOT_REGISTERED" :
        workflowExecutionStatus.ready !== true ? "NEON_WORKFLOW_MIGRATION_NOT_READY" :
        workflowAssetStatus.ready !== true ? "NEON_WORKFLOW_ASSET_REGISTRY_NOT_READY" :
        !workflowPrivateStorageReady ? "NEON_WORKFLOW_PRIVATE_STORAGE_NOT_READY" : "NEON_WORKFLOW_WORKER_NOT_RELEASED";
      const workflowTimelineQuoteReady = Boolean(!workflowQuoteService && !workflowQuoteNode &&
        (workflowFfmpegQuoteConfiguration || (workflowProviderRateCardResolver && workflowDescribeProviderNode)));
      const workflowTimelineExecutionReady = Boolean(resolvedWorkflowTimelineAdapter && workflowExecutionStatus.ready === true &&
        workflowAssetStatus.ready === true && workflowPrivateStorageReady && typeof workflowTimelineWorkspaceContext === "function" &&
        workflowProviderOperationStatus?.ready === true && workflowProviderOperationStatus?.timelineRenderReady === true &&
        workflowExecutionApplication && env.NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED === "true" &&
        workflowTimelineQuoteReady && resolvedWorkflowQuoteService && resolvedWorkflowSettlementResolver && workflowRuntimeReady);
      const workflowTimelineExecutionBlocker = workflowTimelineExecutionReady ? null :
        !resolvedWorkflowTimelineAdapter ? "WORKFLOW_TIMELINE_RENDER_ADAPTER_NOT_REGISTERED" :
        workflowFfmpegQuoteConfigurationError ? workflowFfmpegQuoteConfigurationError :
        workflowExecutionStatus.ready !== true ? "NEON_WORKFLOW_MIGRATION_NOT_READY" :
        workflowAssetStatus.ready !== true ? "NEON_WORKFLOW_ASSET_REGISTRY_NOT_READY" :
        !workflowPrivateStorageReady ? "NEON_WORKFLOW_PRIVATE_STORAGE_NOT_READY" :
        typeof workflowTimelineWorkspaceContext !== "function" ? "CORE_POSTGRES_TIMELINE_WORKSPACE_NOT_CONFIGURED" :
        workflowProviderOperationStatus?.ready !== true ? "NEON_WORKFLOW_PROVIDER_OPERATION_JOURNAL_NOT_READY" :
        workflowProviderOperationStatus?.timelineRenderReady !== true ? "NEON_WORKFLOW_TIMELINE_COMPUTE_SCHEMA_NOT_READY" :
        !workflowExecutionApplication || env.NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED !== "true" ? "WORKFLOW_EXECUTION_DISPATCH_DISABLED" :
        !workflowTimelineQuoteReady || !resolvedWorkflowQuoteService ? "WORKFLOW_FFMPEG_RATE_CARD_NOT_CONFIGURED" :
        !resolvedWorkflowSettlementResolver ? "WORKFLOW_TIMELINE_SETTLEMENT_NOT_CONFIGURED" : "NEON_WORKFLOW_WORKER_NOT_RELEASED";
      const workflowAudioExecutionReady = workflowAudioAdapterReady && workflowProviderOperationStatus?.ready === true &&
        workflowAssetStatus.ready === true && workflowPrivateStorageReady;
      const workflowAudioExecutionBlocker = !workflowAudioAdapterReady ? "WORKFLOW_AUDIO_ADAPTER_NOT_REGISTERED"
        : workflowProviderOperationStatus?.ready !== true ? "NEON_WORKFLOW_PROVIDER_OPERATION_JOURNAL_NOT_READY"
        : workflowAssetStatus.ready !== true ? "NEON_WORKFLOW_ASSET_REGISTRY_NOT_READY"
        : !workflowPrivateStorageReady ? "NEON_WORKFLOW_PRIVATE_STORAGE_NOT_READY" : null;
      // A provider adapter alone is not enough: the canvas must not advertise
      // video execution until the durable schema, private asset registry and
      // private object store are all independently verified ready.
      const workflowVideoExecutionReady = Boolean((workflowVideoAdapter || workflowVideoCapabilityReady) &&
        workflowExecutionStatus.ready === true && workflowAssetStatus.ready === true && workflowPrivateStorageReady &&
        workflowExecutionApplication && env.NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED === "true" &&
        resolvedWorkflowQuoteService && resolvedWorkflowSettlementResolver && workflowRuntimeReady);
      const workflowVideoExecutionBlocker = workflowVideoExecutionReady ? null : workflowVideoQuoteConfigurationError ||
        (!(workflowVideoAdapter || workflowVideoCapabilityReady) ? "WORKFLOW_VIDEO_ADAPTER_NOT_REGISTERED" :
         workflowExecutionStatus.ready !== true ? "NEON_WORKFLOW_MIGRATION_NOT_READY" :
         workflowAssetStatus.ready !== true ? "NEON_WORKFLOW_ASSET_REGISTRY_NOT_READY" :
         !workflowPrivateStorageReady ? "NEON_WORKFLOW_PRIVATE_STORAGE_NOT_READY" :
         !workflowExecutionApplication || env.NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED !== "true" ? "WORKFLOW_EXECUTION_DISPATCH_DISABLED" :
         !resolvedWorkflowQuoteService ? (workflowVideoQuoteConfiguration || workflowProviderRateCardResolver ? "WORKFLOW_VIDEO_QUOTE_SERVICE_NOT_CONFIGURED" : "WORKFLOW_VIDEO_RATE_CARD_NOT_CONFIGURED") :
         !resolvedWorkflowSettlementResolver ? "WORKFLOW_VIDEO_SETTLEMENT_NOT_CONFIGURED" : "NEON_WORKFLOW_WORKER_NOT_RELEASED");
      const workflowVideoTranslationExecutionReady = Boolean(workflowTranslationAdapterReady && workflowTranslationRepository &&
        workflowTranslationStatus?.ready === true && workflowTranslationWorker && workflowTranslationWorkerProcess &&
        workflowExecutionStatus.ready === true &&
        workflowAssetStatus.ready === true && workflowPrivateStorageReady && workflowExecutionApplication &&
        env.NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED === "true" && resolvedWorkflowQuoteService &&
        resolvedWorkflowSettlementResolver && workflowRuntimeReady);
      const workflowVideoTranslationExecutionBlocker = workflowVideoTranslationExecutionReady ? null :
        !workflowTranslationAdapterReady ? "WORKFLOW_VIDEO_TRANSLATION_ADAPTER_NOT_REGISTERED" :
        workflowTranslationStatus?.ready !== true ? "NEON_WORKFLOW_VIDEO_TRANSLATION_MIGRATION_NOT_READY" :
        !workflowTranslationWorker || !workflowTranslationWorkerProcess ? "WORKFLOW_VIDEO_TRANSLATION_WORKER_NOT_RELEASED" :
        workflowExecutionStatus.ready !== true ? "NEON_WORKFLOW_MIGRATION_NOT_READY" :
        workflowAssetStatus.ready !== true ? "NEON_WORKFLOW_ASSET_REGISTRY_NOT_READY" :
        !workflowPrivateStorageReady ? "NEON_WORKFLOW_PRIVATE_STORAGE_NOT_READY" :
        !workflowExecutionApplication || env.NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED !== "true" ? "WORKFLOW_EXECUTION_DISPATCH_DISABLED" :
        !resolvedWorkflowQuoteService ? "WORKFLOW_VIDEO_QUOTE_SERVICE_NOT_CONFIGURED" :
        !resolvedWorkflowSettlementResolver ? "WORKFLOW_VIDEO_SETTLEMENT_NOT_CONFIGURED" : "NEON_WORKFLOW_WORKER_NOT_RELEASED";
      const workflowImageExecutionReady = Boolean(workflowImageAdapterReady && workflowExecutionStatus.ready === true && workflowAssetStatus.ready === true && workflowPrivateStorageReady && workflowExecutionApplication && env.NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED === "true" && resolvedWorkflowQuoteService && resolvedWorkflowSettlementResolver && workflowRuntimeReady);
      const workflowImageExecutionBlocker = workflowImageExecutionReady ? null :
        !workflowImageAdapterReady ? "WORKFLOW_IMAGE_ADAPTER_NOT_REGISTERED" :
        workflowExecutionStatus.ready !== true ? "NEON_WORKFLOW_MIGRATION_NOT_READY" :
        workflowAssetStatus.ready !== true ? "NEON_WORKFLOW_ASSET_REGISTRY_NOT_READY" :
        !workflowPrivateStorageReady ? "NEON_WORKFLOW_PRIVATE_STORAGE_NOT_READY" :
        !workflowExecutionApplication || env.NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED !== "true" ? "WORKFLOW_EXECUTION_DISPATCH_DISABLED" :
        !resolvedWorkflowQuoteService ? "WORKFLOW_IMAGE_QUOTE_SERVICE_NOT_CONFIGURED" :
        !resolvedWorkflowSettlementResolver ? "WORKFLOW_IMAGE_SETTLEMENT_NOT_CONFIGURED" : "NEON_WORKFLOW_WORKER_NOT_RELEASED";
      const workflowBlockers = Object.freeze([
        // Neon worker repositories are not yet the active API lifecycle source.
        // Keep every remaining SQLite-backed API dependency explicit until the durable Supabase workflow API is complete.
        "SQLITE_WORKFLOW_EXECUTOR_NOT_PORTED",
        "SQLITE_WORKFLOW_RUN_STATE_NOT_PORTED",
        
        "SQLITE_WORKFLOW_APPROVALS_NOT_PORTED",
        
        "SQLITE_WORKFLOW_USAGE_ACCOUNTING_NOT_PORTED",
        ...(workflowExecutionStatus.ready === true ? [] : [
          workflowExecutionStatus.schemaReady === true ? "NEON_WORKFLOW_ROLE_PRIVILEGES_INVALID" : "NEON_WORKFLOW_MIGRATION_NOT_READY"
        ]),
        ...(workflowAssetStatus.ready === true ? [] : ["NEON_WORKFLOW_ASSET_REGISTRY_NOT_READY"]),
        ...(workflowPrivateStorageReady ? [] : ["NEON_WORKFLOW_PRIVATE_STORAGE_NOT_READY"]),
        ...((workflowAudioAdapterReady || resolvedWorkflowTimelineAdapter) && workflowProviderOperationStatus?.ready !== true ? ["NEON_WORKFLOW_PROVIDER_OPERATION_JOURNAL_NOT_READY"] : []),
        ...(env.NEON_WORKFLOW_TIMELINE_RENDER_ENABLED === "true" && !workflowTimelineExecutionReady ? [workflowTimelineExecutionBlocker || "WORKFLOW_TIMELINE_RENDER_NOT_READY"] : []),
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
        dubbing: workflowDubbingStatus || { configured: false, ready: false },
        videoTranslation: workflowTranslationStatus || { configured: false, ready: false },
        videoTranslationWorker: Object.freeze({configured:Boolean(workflowTranslationWorker),...(workflowTranslationWorkerProcess?.status()||{running:false,cycles:0,claimed:0,finished:0,recovered:0,failures:0,stopRequested:false,lastCycleAt:null,lastRecoveryAt:null,lastErrorCode:null})}),
        dubbingWebhookWorker: Object.freeze({ configured: Boolean(workflowDubbingWebhookWorker), ...(workflowDubbingWebhookProcess?.status() || { running: false, cycles: 0, claimed: 0, finished: 0, recovered: 0, failures: 0, stopRequested: false, lastCycleAt: null, lastRecoveryAt: null, lastErrorCode: null }) }),
        workflowExecution: Object.freeze({
          backend: "neon-postgres",
          storageReady: workflowExecutionStatus.ready === true && workflowAssetStatus.ready === true,
          privateStorageReady: workflowPrivateStorageReady,
          audioExecutionReady: workflowAudioExecutionReady,
          audioExecutionBlocker: workflowAudioExecutionBlocker,
          mediaExecutionReady: workflowMediaExecutionReady,
          mediaExecutionBlocker: workflowMediaExecutionBlocker,
          qualityExecutionReady: workflowQualityExecutionReady,
          qualityExecutionBlocker: workflowQualityExecutionBlocker,
          timelineExecutionReady: workflowTimelineExecutionReady,
          timelineExecutionBlocker: workflowTimelineExecutionBlocker,
          providerOperationJournalReady: workflowProviderOperationStatus?.ready === true,
          timelineComputeSchemaReady: workflowProviderOperationStatus?.timelineRenderReady === true,
          providerOperationJournalBlocker: workflowProviderOperationStatus?.ready === true ? null : "NEON_WORKFLOW_PROVIDER_OPERATION_JOURNAL_NOT_READY",
          dubbingLifecycleReady: Boolean(workflowDubbingStatus?.ready === true && workflowProviderOperationStatus?.ready === true &&
            workflowAssetStatus.ready === true && workflowPrivateStorageReady && resolvedWorkflowAudioAdapter?.completeDubbing && resolvedWorkflowAudioAdapter?.renewDubbingCompletion),
          dubbingLifecycleBlocker: workflowDubbingStatus?.ready !== true ? "NEON_WORKFLOW_DUBBING_MIGRATION_NOT_READY"
            : workflowProviderOperationStatus?.ready !== true ? "NEON_WORKFLOW_PROVIDER_OPERATION_JOURNAL_NOT_READY"
            : workflowAssetStatus.ready !== true ? "NEON_WORKFLOW_ASSET_REGISTRY_NOT_READY"
            : !workflowPrivateStorageReady ? "NEON_WORKFLOW_PRIVATE_STORAGE_NOT_READY"
            : !resolvedWorkflowAudioAdapter?.completeDubbing ? "WORKFLOW_DUBBING_COMPLETION_ADAPTER_NOT_REGISTERED" : null,
          dubbingWebhookWorkerEnabled: Boolean(workflowDubbingWebhookWorker && workflowDubbingWebhookProcess),
          videoExecutionReady: workflowVideoExecutionReady,
          videoExecutionBlocker: workflowVideoExecutionBlocker,
          videoTranslationExecutionReady: workflowVideoTranslationExecutionReady,
          videoTranslationExecutionBlocker: workflowVideoTranslationExecutionBlocker,
          videoTranslationWorkerEnabled: Boolean(workflowTranslationWorker && workflowTranslationWorkerProcess),
          videoTranslationRepositoryReady: workflowTranslationStatus?.ready === true,
          imageExecutionReady: workflowImageExecutionReady,
          imageExecutionBlocker: workflowImageExecutionBlocker,
          assetRegistryReady: workflowAssetStatus.ready === true,
          workspaceContextReady: typeof workflowWorkspaceContext === "function",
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
          runtimeReady: workflowRuntimeReady,
          dispatchReady: workflowDispatchReady,
          roleKind: workflowExecutionStatus.roleKind,
          blocker: workflowBlockers[0] || null,
          blockers: workflowBlockers,
          repository: workflowExecutionStatus,
          assets: workflowAssetStatus
        }),
        storage: storageStatus,
        workflowWorker: Object.freeze({
          configured: Boolean(workflowWorker),
          ...(workflowWorkerProcess?.status() || { running: false, cycles: 0, claimed: 0, finished: 0, recovered: 0, failures: 0, stopRequested: false, lastCycleAt: null, lastRecoveryAt: null, lastErrorCode: null })
        }),
        transformationWorker: Object.freeze({
          configured: Boolean(transformationWorker),
          ...(transformationWorkerProcess?.status() || { running: false, cycles: 0, claimed: 0, finished: 0, recovered: 0, failures: 0, stopRequested: false, lastCycleAt: null, lastRecoveryAt: null, lastErrorCode: null })
        }),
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
      videoApprovals,
      workflowExecutions,
      workflowAssets,
      workflowAssetUploads,
      workflowDubbingRepository,
      workflowProviderOperations,
      workflowMediaAdapter: resolvedWorkflowMediaAdapter,
      workflowQualityAdapter: resolvedWorkflowQualityAdapter,
      workflowTimelineAdapter: resolvedWorkflowTimelineAdapter,
      workflowTimelineWorkspaceContext,
      workflowTranslationAdapter: workflowTranslationAdapterReady ? resolvedWorkflowTranslationAdapter : null,
      workflowTranslationRepository,
      workflowTranslationWorker,
      workflowTranslationWorkerProcess,
      workflowDubbingWebhookReceiver,
      workflowQuoteService: resolvedWorkflowQuoteService,
      workflowProviderCostEstimator,
      workflowAuthorizeProjectWrite,
      workflowExecutionApplication,
      workflowSettlementResolver: resolvedWorkflowSettlementResolver,
      workflowProviderEvidenceResolver,
      workflowWorker,
      transformationWorker,
      transformationWorkerProcess,
      videoTransformations,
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
      async startWorkflowWorker() {
        if (closed) throw new Error("Neon staging runtime is closed.");
        if (!workflowWorker || !workflowWorkerProcess) throw new Error("Neon workflow worker is not configured with a registered node executor.");
        const readiness = await checkReadiness();
        if (readiness.workflowExecution?.runtimeReady !== true || readiness.workflowExecution?.storageReady !== true ||
            readiness.workflowExecution?.assetRegistryReady !== true || readiness.workflowExecution?.privateStorageReady !== true ||
            readiness.workflowExecution?.dispatchReady !== true) {
          throw new Error("Neon workflow worker cannot start until durable tables, private object storage, quote admission, provider settlement and the dispatch gate are ready.");
        }
        return workflowWorkerProcess.start();
      },
      async stopWorkflowWorker() {
        if (!workflowWorkerProcess) return Object.freeze({ stopped: true, configured: false });
        return workflowWorkerProcess.stop();
      },
      async startDubbingWebhookWorker() {
        if (closed) throw new Error("Neon staging runtime is closed.");
        if (!workflowDubbingWebhookWorker || !workflowDubbingWebhookProcess) throw new Error("ElevenLabs dubbing webhook worker is not explicitly enabled.");
        const readiness = await checkReadiness();
        if (readiness.workflowExecution?.dubbingLifecycleReady !== true || readiness.dubbing?.ready !== true) throw new Error("Dubbing webhook worker cannot start until its workflow dubbing tables, RPCs and governed completion adapter are ready.");
        return workflowDubbingWebhookProcess.start();
      },
      async startTranslationCompletionWorker() {
        if (closed) throw new Error("Neon staging runtime is closed.");
        if (!workflowTranslationWorker || !workflowTranslationWorkerProcess) throw new Error("HeyGen translation completion worker is not explicitly enabled.");
        const readiness = await checkReadiness();
        if (readiness.workflowExecution?.videoTranslationExecutionReady !== true || readiness.videoTranslation?.ready !== true) {
          throw new Error("HeyGen translation completion worker cannot start until its task migration, private asset storage, workflow dispatch, quote and settlement dependencies are ready.");
        }
        return workflowTranslationWorkerProcess.start();
      },
      async stopTranslationCompletionWorker() {
        if (!workflowTranslationWorkerProcess) return Object.freeze({ stopped: true, configured: false });
        return workflowTranslationWorkerProcess.stop();
      },
      async stopDubbingWebhookWorker() {
        if (!workflowDubbingWebhookProcess) return Object.freeze({ stopped: true, configured: false });
        return workflowDubbingWebhookProcess.stop();
      },
      async close() {
        if (closed) return;
        closed = true;
        if (workerProcess) await workerProcess.stop();
        if (transformationWorkerProcess) await transformationWorkerProcess.stop();
        if (workflowWorkerProcess) await workflowWorkerProcess.stop();
        if (workflowDubbingWebhookProcess) await workflowDubbingWebhookProcess.stop();
        if (workflowTranslationWorkerProcess) await workflowTranslationWorkerProcess.stop();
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
