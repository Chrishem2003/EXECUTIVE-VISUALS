import { createCloudAssetAuthorizer } from "./cloud-asset-auth.mjs";
import { createCloudAssetService } from "./cloud-asset-service.mjs";
import { createFfprobeVideoOutputValidator, createPrivateVideoOutputIngestor } from "./private-video-output-ingestion.mjs";
import { createFalVideoProviderAdapter } from "./fal-video-provider-registration.mjs";
import { createRunwayModelRouterVideoAdapter } from "./runway-model-router-video-adapter.mjs";
import { createRunwayCloudVideoAdapter } from "./runway-cloud-video-adapter.mjs";
import { createRunwayTaskActualCostResolver } from "./runway-task-actual-cost-resolver.mjs";
import { createRunwaySourceAssetResolver } from "./runway-source-asset-resolver.mjs";
import { createNeonObjectStorage } from "./neon-object-storage.mjs";
import { createNeonWorkflowVideoSourceAssets } from "./neon-workflow-video-source-assets.mjs";
import { resolveNeonStagingIdentity } from "./neon-staging-identity.mjs";
import { createLumaRay32Adapter } from "./luma-ray32-video-adapter.mjs";
import { createLumaActualCostResolver } from "./luma-actual-cost-resolver.mjs";
import { createLumaProviderFileService } from "./luma-provider-file-service.mjs";

const MAX_FAL_PRIVATE_IMAGE_BYTES = 10 * 1024 * 1024;

/**
 * Build the production-shaped Neon staging provider registry.
 *
 * FAL uses its exact-model billing ledger. Luma Ray 3.2 uses settled account
 * credits at an explicitly configured USD rate and durable provider-file
 * mappings. Runway Model Router uses the completed task's realized cost.credits
 * receipt. All providers share private output ingestion. Construction performs
 * no provider or storage requests.
 */
export function createNeonStagingProviderAdapters({
  env = process.env,
  fetchImpl = globalThis.fetch,
  storage = null,
  workflowAssets = null,
  providerDependencies = {},
  ffprobePath = env.FFPROBE_PATH || "ffprobe",
  allowedOutputHosts = ["fal.media", "*.fal.media"],
  maxBytesPerOutput = 250 * 1024 * 1024,
  maxTotalBytes = 500 * 1024 * 1024,
  timeoutMs = 30000
} = {}) {
  if (env.NEON_STAGING_RUNTIME_ENABLED !== "true") {
    throw new Error("Neon staging provider adapters require the explicitly enabled staging runtime.");
  }
  resolveNeonStagingIdentity({ env });
  if (env.CLOUD_VIDEO_WORKER_ENABLED !== "true" ||
      env.VIDEO_GATEWAY_ENABLED !== "true" ||
      env.VIDEO_GATEWAY_ALLOW_REMOTE !== "true") {
    throw new Error("Neon video execution requires explicit worker, gateway and remote-execution gates.");
  }
  if (String(env.CLOUD_MEDIA_STORAGE_PROVIDER || "").toLowerCase() !== "neon") {
    throw new Error("Neon staging provider adapters require CLOUD_MEDIA_STORAGE_PROVIDER=neon.");
  }
  if (!env.SUPABASE_URL || !(env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY)) {
    throw new Error("Neon staging media publication requires server-side Supabase asset metadata credentials.");
  }
  if (typeof fetchImpl !== "function") throw new Error("Neon staging provider adapters require fetch.");
  if (!providerDependencies || typeof providerDependencies !== "object" || Array.isArray(providerDependencies)) {
    throw new Error("Neon staging provider dependencies must be an object.");
  }

  const serviceRoleKey = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
  const bucket = env.NEON_STORAGE_BUCKET || "executive-visuals-media";
  if (bucket !== "executive-visuals-media") {
    throw new Error("Neon staging assets must use the canonical executive-visuals-media bucket until metadata and cleanup contracts support configurable buckets.");
  }
  const falRequested = Boolean(String(env.FAL_VIDEO_MODEL || "").trim() || env.FAL_KEY || env.FAL_BILLING_KEY);
  const lumaRequested = env.LUMA_VIDEO_ENABLED === "true" || env.LUMA_VIDEO_ALLOW_REMOTE === "true";
  const runwayRouterRequested = env.RUNWAY_MODEL_ROUTER_ENABLED === "true";
  const runwayDirectRequested = env.RUNWAY_DIRECT_VIDEO_ENABLED === "true";
  const runwayModels = String(env.RUNWAY_VIDEO_MODELS || env.RUNWAY_VIDEO_MODEL || "")
    .split(",").map(value => value.trim()).filter(Boolean);
  let lumaOutputHosts = [];
  let runwayOutputHosts = [];
  let runwayToolByModel = {};
  if (lumaRequested) {
    if (env.LUMA_VIDEO_ENABLED !== "true" || env.LUMA_VIDEO_ALLOW_REMOTE !== "true" ||
        env.VIDEO_GATEWAY_ENABLED !== "true" || env.VIDEO_GATEWAY_ALLOW_REMOTE !== "true" ||
        !String(env.LUMA_AGENTS_API_KEY || "").trim()) {
      throw new Error("Luma requires the global and provider-specific remote-execution gates plus a server-side LUMA_AGENTS_API_KEY.");
    }
    lumaOutputHosts = String(env.LUMA_OUTPUT_HOSTS || "").split(",").map(value => value.trim()).filter(Boolean);
    if (lumaOutputHosts.length < 1 || lumaOutputHosts.length > 100 ||
        lumaOutputHosts.some(host => !/^(?:\*\.)?[a-z0-9.-]{1,253}$/i.test(host))) {
      throw new Error("Luma output ingestion requires an explicit bounded LUMA_OUTPUT_HOSTS allowlist.");
    }
  }
  if (runwayRouterRequested) {
    if (env.RUNWAY_VIDEO_ALLOW_REMOTE !== "true" || !String(env.RUNWAY_VIDEO_ROUTER_CONFIG || "").trim() ||
        !String(env.RUNWAY_API_KEY || env.RUNWAYML_API_SECRET || "").trim()) {
      throw new Error("Runway Model Router requires its explicit remote gate, router configuration ID and server-side API key.");
    }
  }
  if (runwayDirectRequested) {
    if (env.VIDEO_GATEWAY_ENABLED !== "true" || env.VIDEO_GATEWAY_ALLOW_REMOTE !== "true" ||
        env.RUNWAY_VIDEO_ALLOW_REMOTE !== "true" || !String(env.RUNWAY_API_KEY || env.RUNWAYML_API_SECRET || "").trim()) {
      throw new Error("Direct Runway models require global and provider remote-execution gates plus a server-side API key.");
    }
    if (!runwayModels.length || runwayModels.length > 20 || new Set(runwayModels).size !== runwayModels.length) {
      throw new Error("Direct Runway execution requires a non-empty, unique list of explicitly supported RUNWAY_VIDEO_MODELS.");
    }
    if (env.RUNWAY_WORKSPACE_USAGE_ENABLED !== "true") {
      throw new Error("Direct Runway models require the linked workspace per-generation usage gate.");
    }
    const rawToolMap = providerDependencies.runwayToolByModel ?? env.RUNWAY_TASK_BILLING_TOOL_MAP ?? "{}";
    try { runwayToolByModel = typeof rawToolMap === "string" ? JSON.parse(rawToolMap) : rawToolMap; }
    catch { throw new Error("RUNWAY_TASK_BILLING_TOOL_MAP must be valid JSON with exact workspace usage tool names."); }
    if (!runwayToolByModel || typeof runwayToolByModel !== "object" || Array.isArray(runwayToolByModel)) {
      throw new Error("RUNWAY_TASK_BILLING_TOOL_MAP must be a JSON object.");
    }
  }
  if (runwayRouterRequested || runwayDirectRequested) {
    runwayOutputHosts = String(env.RUNWAY_OUTPUT_HOSTS || "").split(",").map(value => value.trim()).filter(Boolean);
    if (runwayOutputHosts.length < 1 || runwayOutputHosts.length > 100 ||
        runwayOutputHosts.some(host => !/^(?:\*\.)?[a-z0-9.-]{1,253}$/i.test(host))) {
      throw new Error("Runway output ingestion requires an explicit bounded RUNWAY_OUTPUT_HOSTS allowlist.");
    }
  }
  const neonStorage = storage || createNeonObjectStorage({
    endpoint: env.NEON_STORAGE_ENDPOINT,
    region: env.NEON_STORAGE_REGION,
    accessKeyId: env.NEON_STORAGE_ACCESS_KEY_ID,
    secretAccessKey: env.NEON_STORAGE_SECRET_ACCESS_KEY,
    bucket,
    fetchImpl,
    timeoutMs,
    maxBytes: maxTotalBytes
  });
  if (neonStorage.bucket && neonStorage.bucket !== bucket) {
    throw new Error("Injected Neon storage bucket does not match the canonical asset metadata bucket.");
  }
  const authorizeAsset = createCloudAssetAuthorizer({
    url: env.SUPABASE_URL, serviceRoleKey, fetchImpl,
    timeoutMs: Math.min(timeoutMs, 8000)
  });
  const privateAssets = createCloudAssetService({
    url: env.SUPABASE_URL, serviceRoleKey, fetchImpl,
    storageProvider: "neon", neon: {
      endpoint: env.NEON_STORAGE_ENDPOINT,
      region: env.NEON_STORAGE_REGION,
      accessKeyId: env.NEON_STORAGE_ACCESS_KEY_ID,
      secretAccessKey: env.NEON_STORAGE_SECRET_ACCESS_KEY,
      bucket
    },
    storage: neonStorage, authorize: authorizeAsset,
    storageTimeoutMs: Math.min(timeoutMs, 30000),
    metadataTimeoutMs: timeoutMs,
    authorizationTimeoutMs: Math.min(timeoutMs, 8000),
    maxBytes: maxBytesPerOutput
  });
  const sourceAssets = workflowAssets
    ? createNeonWorkflowVideoSourceAssets({ workflowAssets, storage: neonStorage, fallbackAssets: privateAssets.assets })
    : privateAssets.assets;
  const validateMedia = createFfprobeVideoOutputValidator({
    ffprobePath, timeoutMs: Math.min(timeoutMs, 15000)
  });
  const outputIngestor = createPrivateVideoOutputIngestor({
    assets: privateAssets.assets,
    allowedHosts: [...new Set([...allowedOutputHosts, ...runwayOutputHosts, ...lumaOutputHosts])],
    validateMedia,
    timeoutMs,
    maxBytesPerOutput,
    maxTotalBytes
  });
  const ingestOutputs = args => outputIngestor.ingest(args);
  const adapters = [];
  let lumaFileRepository = null;
  let runwayTaskActualCostResolver = null;
  const sourceResolver = (runwayRouterRequested || runwayDirectRequested)
    ? createRunwaySourceAssetResolver({
        assets: sourceAssets, fetchImpl, supabaseUrl: env.SUPABASE_URL,
        storageProvider: "neon", neonEndpoint: env.NEON_STORAGE_ENDPOINT,
        neonBucket: bucket, ffprobePath, maxBytes: maxBytesPerOutput, timeoutMs
      })
    : null;
  const falSourceResolver = falRequested
    ? createRunwaySourceAssetResolver({
        assets: sourceAssets, fetchImpl, supabaseUrl: env.SUPABASE_URL,
        storageProvider: "neon", neonEndpoint: env.NEON_STORAGE_ENDPOINT,
        neonBucket: bucket, ffprobePath, maxBytes: MAX_FAL_PRIVATE_IMAGE_BYTES, timeoutMs
      })
    : null;
  const prepareFalInput = async (input, context = {}) => {
    const imageIds = Array.isArray(input?.referenceImageAssetIds) && input.referenceImageAssetIds.length
      ? input.referenceImageAssetIds
      : Array.isArray(input?.referenceAssetIds) ? input.referenceAssetIds : [];
    const startFrameId = input?.startFrameAssetId || null;
    if (imageIds.length > 1 || startFrameId && imageIds.length) {
      throw Object.assign(new Error("FAL staging supports one private image input per generation."), {
        code: "VIDEO_INPUT_ASSET_RESOLUTION_FAILED"
      });
    }
    const assetId = startFrameId || imageIds[0] || null;
    if (!assetId) {
      if (input?.referenceImageDataUrl) {
        throw Object.assign(new Error("FAL staging accepts uploaded private image assets, not client-supplied data URLs."), {
          code: "VIDEO_INPUT_ASSET_RESOLUTION_REQUIRED"
        });
      }
      return input;
    }
    const projectId = input.projectId || context.job?.project_id || null;
    const prepared = await falSourceResolver.prepare({
      ...input,
      model: "fal",
      operation: "image-to-video",
      projectId,
      startFrameAssetId: assetId,
      referenceImageAssetIds: [],
      referenceAssetIds: []
    }, context);
    const frame = prepared?.firstFrame;
    if (!frame?.buffer || !Buffer.isBuffer(frame.buffer) ||
        !["image/jpeg", "image/png", "image/webp"].includes(frame.mimeType)) {
      throw Object.assign(new Error("FAL private image resolver returned an invalid image payload."), {
        code: "VIDEO_INPUT_ASSET_RESOLUTION_FAILED"
      });
    }
    const dataUrl = "data:" + frame.mimeType + ";base64," + frame.buffer.toString("base64");
    if (dataUrl.length > 14 * 1024 * 1024) {
      throw Object.assign(new Error("FAL private image exceeds the configured inline input limit."), {
        code: "VIDEO_INPUT_ASSET_TOO_LARGE"
      });
    }
    return { ...input, referenceImageDataUrl: dataUrl };
  };
  if (falRequested) {
    adapters.push(createFalVideoProviderAdapter({
      env, fetchImpl, ingestOutputs, prepareInput: prepareFalInput
    }));
  }
  if (runwayRouterRequested) {
    adapters.push(createRunwayModelRouterVideoAdapter({
      configId: env.RUNWAY_VIDEO_ROUTER_CONFIG,
      apiKey: env.RUNWAY_API_KEY || env.RUNWAYML_API_SECRET,
      enabled: true, allowRemote: true, fetchImpl,
      prepareInput: sourceResolver.prepare,
      ingestOutputs, timeoutMs: Math.min(timeoutMs, 30000)
    }));
  }
  if (runwayDirectRequested) {
    runwayTaskActualCostResolver = providerDependencies.runwayTaskActualCostResolver ||
      createRunwayTaskActualCostResolver({
        apiKey: env.RUNWAY_API_KEY || env.RUNWAYML_API_SECRET,
        enabled: true,
        fetchImpl,
        timeoutMs: Math.min(timeoutMs, 30000),
        usdPerCredit: env.RUNWAY_USD_PER_CREDIT,
        toolByModel: runwayToolByModel
      });
    if (typeof runwayTaskActualCostResolver !== "function" ||
        typeof runwayTaskActualCostResolver.assertAvailable !== "function") {
      throw new Error("Direct Runway registration requires an authoritative linked-workspace task billing resolver with a live readiness probe.");
    }
    const supportedModels = Array.isArray(runwayTaskActualCostResolver.supportedModels)
      ? runwayTaskActualCostResolver.supportedModels
      : Object.keys(runwayToolByModel);
    if (runwayModels.some(model => !supportedModels.includes(model))) {
      throw new Error("Every direct Runway model requires an exact configured per-generation workspace usage tool mapping.");
    }
    for (const model of runwayModels) {
      adapters.push(createRunwayCloudVideoAdapter({
        model,
        apiKey: env.RUNWAY_API_KEY || env.RUNWAYML_API_SECRET,
        enabled: true,
        allowRemote: true,
        fetchImpl,
        prepareInput: sourceResolver.prepare,
        ingestOutputs,
        resolveActualCost: runwayTaskActualCostResolver,
        assertActualCostReady: runwayTaskActualCostResolver.assertAvailable,
        timeoutMs: Math.min(timeoutMs, 30000)
      }));
    }
  }
  if (lumaRequested) {
    const lumaClient = providerDependencies.lumaClient || createLumaRay32Adapter({
      apiKey: env.LUMA_AGENTS_API_KEY,
      fetchImpl,
      timeoutMs: Math.min(timeoutMs, 30000)
    });
    if (!lumaClient || typeof lumaClient.prepareInput !== "function" ||
        typeof lumaClient.submit !== "function" || typeof lumaClient.getStatus !== "function") {
      throw new Error("Luma registration requires a compatible Ray 3.2 client.");
    }
    let lumaPrepareInput = providerDependencies.lumaPrepareInput;
    lumaFileRepository = providerDependencies.lumaFileRepository || null;
    if (!lumaPrepareInput) {
      if (providerDependencies.lumaFileService) {
        lumaPrepareInput = providerDependencies.lumaFileService.resolveInput;
      } else {
        if (!lumaFileRepository) {
          throw new Error("Luma Neon staging requires a worker-pool-backed Neon provider-file repository; Supabase provider-file metadata is not permitted.");
        }
        const lumaFileService = createLumaProviderFileService({
          assets: sourceAssets, adapter: lumaClient, repository: lumaFileRepository,
          fetchImpl, timeoutMs: Math.min(timeoutMs, 30000), maxBytes: maxBytesPerOutput,
          storageProvider: "neon", neonEndpoint: env.NEON_STORAGE_ENDPOINT, neonBucket: bucket
        });
        lumaPrepareInput = lumaFileService.resolveInput;
      }
    }
    if (typeof lumaPrepareInput !== "function") {
      throw new Error("Luma registration requires its durable owner/project-scoped private-file resolver.");
    }
    const resolveLumaActualCost = providerDependencies.resolveLumaActualCost ||
      createLumaActualCostResolver({ usdPerCredit: env.LUMA_USD_PER_CREDIT });
    if (typeof resolveLumaActualCost !== "function") {
      throw new Error("Luma registration requires its settled account-credit cost resolver.");
    }
    const lumaModel = "ray-3.2";
    const assertLumaEnabled = () => {
      if (env.VIDEO_GATEWAY_ENABLED !== "true" || env.VIDEO_GATEWAY_ALLOW_REMOTE !== "true" ||
          env.LUMA_VIDEO_ENABLED !== "true" || env.LUMA_VIDEO_ALLOW_REMOTE !== "true") {
        throw Object.assign(new Error("Luma remote video execution is disabled."), { code: "LUMA_VIDEO_REMOTE_DISABLED" });
      }
    };
    adapters.push(Object.freeze({
      provider: "luma",
      model: lumaModel,
      minimumPollIntervalMs: lumaClient.minimumPollIntervalMs || 5000,
      async prepareInput(input, context = {}) {
        if (!input || typeof input !== "object" || Array.isArray(input) ||
            input.provider !== "luma" || input.model !== lumaModel) {
          throw Object.assign(new Error("Luma job provider/model identity does not match Ray 3.2."), { code: "VIDEO_JOB_INPUT_MISMATCH" });
        }
        const hasReferences = Boolean(input.startFrame || input.endFrame || input.startFrameAssetId ||
          input.endFrameAssetId || input.sourceVideoAssetId || input.sourceVideo || input.source ||
          input.sourceGenerationId) ||
          (Array.isArray(input.keyframes) && input.keyframes.length > 0) ||
          (Array.isArray(input.keyframeAssetIds) && input.keyframeAssetIds.length > 0) ||
          (Array.isArray(input.referenceAssetIds) && input.referenceAssetIds.length > 0);
        if (hasReferences && typeof lumaPrepareInput !== "function") {
          throw Object.assign(new Error("Luma reference media requires an authenticated owner/project-scoped resolver."), {
            code: "LUMA_VIDEO_INPUT_ASSET_RESOLUTION_REQUIRED"
          });
        }
        const resolved = typeof lumaPrepareInput === "function" ? await lumaPrepareInput(input, context) : input;
        if (!resolved || typeof resolved !== "object" || Array.isArray(resolved) ||
            resolved.provider !== "luma" || resolved.model !== lumaModel) {
          throw Object.assign(new Error("Luma input resolver returned an invalid or mismatched request."), {
            code: "LUMA_VIDEO_INPUT_INVALID"
          });
        }
        const ownerId = context?.job?.owner_id;
        if (typeof ownerId !== "string" || !ownerId.trim() || ownerId.length > 256) {
          throw Object.assign(new Error("Luma user attribution requires the stable internal owner ID."), {
            code: "LUMA_VIDEO_OWNER_ID_REQUIRED"
          });
        }
        return Object.freeze({
          provider: "luma", model: lumaModel,
          payload: await lumaClient.prepareInput({ ...resolved, user_id: ownerId })
        });
      },
      async submit(prepared) {
        assertLumaEnabled();
        if (!prepared || prepared.provider !== "luma" || prepared.model !== lumaModel ||
            !prepared.payload || typeof prepared.payload !== "object") {
          throw Object.assign(new Error("Luma prepared payload does not match Ray 3.2."), { code: "VIDEO_JOB_INPUT_MISMATCH" });
        }
        return lumaClient.submit(prepared.payload);
      },
      async getStatus(taskId, context) {
        assertLumaEnabled();
        return lumaClient.getStatus(taskId, context);
      },
      async ingestOutputs(args) {
        return ingestOutputs({ ...args, provider: "luma", model: lumaModel });
      },
      async resolveActualCost(args) {
        return resolveLumaActualCost({ ...args, provider: "luma", model: lumaModel });
      }
    }));
  }
  if (adapters.length < 1) {
    throw new Error("Neon staging requires at least one explicitly configured, billing-capable video provider adapter.");
  }

  const authorizeJob = async ({ ownerId, projectId } = {}) => {
    if (typeof ownerId !== "string" || typeof projectId !== "string" ||
        !projectId.trim()) return false;
    try {
      return await authorizeAsset({ ownerId, projectId, action: "write" }) === true;
    } catch {
      return false;
    }
  };

  const checkReadiness = async () => {
    let ready = true;
    let lumaProviderFiles = null;
    if (lumaRequested) {
      if (typeof lumaFileRepository?.checkReadiness === "function") {
        lumaProviderFiles = await lumaFileRepository.checkReadiness();
        ready = ready && lumaProviderFiles?.ready === true;
      } else {
        const injectedResolver = typeof providerDependencies.lumaPrepareInput === "function" ||
          typeof providerDependencies.lumaFileService?.resolveInput === "function";
        lumaProviderFiles = Object.freeze({
          ready: injectedResolver,
          source: injectedResolver ? "injected-test-adapter" : "missing-neon-repository"
        });
        ready = ready && injectedResolver;
      }
    }
    let runwayBilling = null;
    if (runwayTaskActualCostResolver) {
      const available = await runwayTaskActualCostResolver.assertAvailable();
      runwayBilling = Object.freeze({ ready: available === true, usdPerCredit: runwayTaskActualCostResolver.usdPerCredit || null });
      ready = ready && runwayBilling.ready;
    }
    return Object.freeze({ ready, lumaProviderFiles, runwayBilling });
  };

  return Object.freeze({
    adapters: Object.freeze(adapters),
    storage: neonStorage,
    assets: privateAssets.assets,
    authorizeJob,
    checkReadiness,
    readiness: Object.freeze({
      provider: adapters.length === 1 ? adapters[0].provider : "multi-provider",
      model: adapters.length === 1 ? adapters[0].model : null,
      providers: Object.freeze(adapters.map(adapter => Object.freeze({
        provider: adapter.provider, model: adapter.model,
        billing: adapter.provider === "fal" ? "fal-task-usage" :
          adapter.provider === "luma" ? "luma-settled-credits-at-configured-usd-rate" :
          adapter.model === "model-router" ? "runway-model-router-task-cost" :
          "runway-linked-workspace-per-generation-credits"
      }))),
      storage: "neon-private",
      metadata: "supabase",
      providerFileMetadata: lumaRequested ? "neon-postgres-worker-only" : null,
      billing: adapters.length === 1
        ? (adapters[0].provider === "fal" ? "fal-task-usage" :
          adapters[0].provider === "luma" ? "luma-settled-credits-at-configured-usd-rate" :
          adapters[0].model === "model-router" ? "runway-model-router-task-cost" :
          "runway-linked-workspace-per-generation-credits")
        : "provider-specific-task-cost"
    })
  });
}
