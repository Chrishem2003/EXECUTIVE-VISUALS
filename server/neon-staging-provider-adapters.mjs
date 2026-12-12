import { createCloudAssetAuthorizer } from "./cloud-asset-auth.mjs";
import { createCloudAssetService } from "./cloud-asset-service.mjs";
import { createFfprobeVideoOutputValidator, createPrivateVideoOutputIngestor } from "./private-video-output-ingestion.mjs";
import { createFalVideoProviderAdapter } from "./fal-video-provider-registration.mjs";
import { createRunwayModelRouterVideoAdapter } from "./runway-model-router-video-adapter.mjs";
import { createRunwayCloudVideoAdapter } from "./runway-cloud-video-adapter.mjs";
import { createRunwayTaskActualCostResolver } from "./runway-task-actual-cost-resolver.mjs";
import { createRunwayAleph2TransformationAdapter } from "./runway-aleph2-transformation-adapter.mjs";
import { createNeonAleph2TransformationDependencies } from "./neon-aleph2-transformation-dependencies.mjs";
import { createRunwaySourceAssetResolver } from "./runway-source-asset-resolver.mjs";
import { createNeonObjectStorage } from "./neon-object-storage.mjs";
import { resolveNeonStagingIdentity } from "./neon-staging-identity.mjs";

function matchesHost(host,pattern){
 const normalized=String(pattern||"").toLowerCase();
 const value=String(host||"").toLowerCase();
 return normalized.startsWith("*.") ? value.endsWith(normalized.slice(1)) && value!==normalized.slice(2) : value===normalized;
}

/**
 * Build the production-shaped Neon staging provider registry.
 *
 * FAL and Runway Model Router retain their normal video-generation contracts.
 * Aleph 2.0 is separately registered as a durable video-transformation adapter:
 * it uses the direct Runway video-to-video endpoint, task-level cost evidence,
 * owner-scoped private inputs, private output ingestion and technical ffprobe QA.
 * Construction performs no provider or storage requests.
 */
export function createNeonStagingProviderAdapters({
  env = process.env,
  fetchImpl = globalThis.fetch,
  storage = null,
  ffprobePath = env.FFPROBE_PATH || "ffprobe",
  ffmpegPath = env.FFMPEG_PATH || "ffmpeg",
  execFileImpl = undefined,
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

  const serviceRoleKey = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
  const bucket = env.NEON_STORAGE_BUCKET || "executive-visuals-media";
  if (bucket !== "executive-visuals-media") {
    throw new Error("Neon staging assets must use the canonical executive-visuals-media bucket until metadata and cleanup contracts support configurable buckets.");
  }
  const falRequested = Boolean(String(env.FAL_VIDEO_MODEL || "").trim() || env.FAL_KEY || env.FAL_BILLING_KEY);
  const runwayRouterRequested = env.RUNWAY_MODEL_ROUTER_ENABLED === "true";
  const aleph2Requested = env.RUNWAY_ALEPH2_TRANSFORMATION_ENABLED === "true";
  const runwayRequested = runwayRouterRequested || aleph2Requested;
  let runwayOutputHosts = [];
  if (runwayRouterRequested) {
    if (env.RUNWAY_VIDEO_ALLOW_REMOTE !== "true" ||
        !String(env.RUNWAY_VIDEO_ROUTER_CONFIG || "").trim() ||
        !String(env.RUNWAY_API_KEY || env.RUNWAYML_API_SECRET || "").trim()) {
      throw new Error("Runway Model Router requires its explicit remote gate, configuration ID and server-side API key.");
    }
  }
  if (aleph2Requested) {
    if (env.RUNWAY_VIDEO_ALLOW_REMOTE !== "true" ||
        !String(env.RUNWAY_API_KEY || env.RUNWAYML_API_SECRET || "").trim()) {
      throw new Error("Runway Aleph 2.0 requires its explicit remote gate and server-side API key.");
    }
  }
  if (runwayRequested) {
    runwayOutputHosts = String(env.RUNWAY_OUTPUT_HOSTS || "").split(",").map(value => value.trim().toLowerCase()).filter(Boolean);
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
  const validateMedia = createFfprobeVideoOutputValidator({
    ffprobePath, timeoutMs: Math.min(timeoutMs, 15000)
  });
  const outputIngestor = createPrivateVideoOutputIngestor({
    assets: privateAssets.assets,
    allowedHosts: [...new Set([...allowedOutputHosts, ...runwayOutputHosts])],
    validateMedia,
    timeoutMs,
    maxBytesPerOutput,
    maxTotalBytes
  });
  const ingestOutputs = args => outputIngestor.ingest(args);
  const adapters = [];
  if (falRequested) {
    adapters.push(createFalVideoProviderAdapter({ env, fetchImpl, ingestOutputs }));
  }

  const sourceResolver = runwayRequested ? createRunwaySourceAssetResolver({
    assets: privateAssets.assets, fetchImpl, supabaseUrl: env.SUPABASE_URL,
    storageProvider: "neon", neonEndpoint: env.NEON_STORAGE_ENDPOINT,
    neonBucket: bucket, ffprobePath, ffmpegPath,
    ...(typeof execFileImpl === "function" ? { execFileImpl } : {}),
    maxBytes: maxBytesPerOutput, timeoutMs
  }) : null;

  if (runwayRouterRequested) {
    adapters.push(createRunwayModelRouterVideoAdapter({
      configId: env.RUNWAY_VIDEO_ROUTER_CONFIG,
      apiKey: env.RUNWAY_API_KEY || env.RUNWAYML_API_SECRET,
      enabled: true, allowRemote: true, fetchImpl,
      prepareInput: sourceResolver.prepare,
      ingestOutputs, timeoutMs: Math.min(timeoutMs, 30000)
    }));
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

  const authorizeTransformationSubmit = async ({ ownerId, projectId, jobId, planId, adapterId, operation } = {}) => {
    if (operation !== "submit" ||
        typeof ownerId !== "string" || typeof projectId !== "string" || typeof jobId !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(ownerId) ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(projectId) ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(jobId) ||
        planId !== undefined && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(planId)) ||
        adapterId !== "runway:aleph2") return false;
    try {
      return await authorizeAsset({ ownerId, projectId, action: "write" }) === true;
    } catch {
      return false;
    }
  };

  let transformationDependencies = null;
  if (aleph2Requested) {
    const taskCostResolver = createRunwayTaskActualCostResolver({ enabled: true });
    const runwayAleph2CloudAdapter = createRunwayCloudVideoAdapter({
      model: "aleph2",
      apiKey: env.RUNWAY_API_KEY || env.RUNWAYML_API_SECRET,
      enabled: env.VIDEO_GATEWAY_ENABLED === "true",
      allowRemote: env.RUNWAY_VIDEO_ALLOW_REMOTE === "true",
      fetchImpl,
      prepareInput: async (input, context = {}) => {
        const cached = context?.prepared?.providerPrepared;
        if (!cached) return sourceResolver.prepare(input, context);
        // The transformation executor converts normalized keyframe positions
        // into source-video seconds after mediaIO preparation. Rebind the
        // already-resolved private image bytes to those authoritative seconds.
        const requested = Array.isArray(input?.keyframes) ? input.keyframes : [];
        const preparedFrames = Array.isArray(cached.keyframes) ? cached.keyframes : [];
        if (requested.length !== preparedFrames.length ||
            requested.some((frame, index) => !Number.isFinite(frame?.at) ||
              preparedFrames[index]?.buffer == null || !(preparedFrames[index].buffer instanceof Uint8Array))) {
          throw Object.assign(new Error("Aleph 2.0 cached keyframe bytes do not match the normalized request."), {
            code: "VIDEO_TRANSFORM_KEYFRAME_PREPARATION_FAILED"
          });
        }
        return {
          ...cached,
          keyframes: preparedFrames.map((frame, index) => ({ ...frame, at: requested[index].at }))
        };
      },
      ingestOutputs,
      resolveActualCost: taskCostResolver,
      assertActualCostReady: taskCostResolver.assertAvailable,
      timeoutMs: Math.min(timeoutMs, 30000)
    });
    const capabilities = {
      operations: ["vehicle_replace", "wardrobe_replace", "wardrobe_transform", "object_replace",
        "background_replace", "person_replace", "style_transfer", "visual_restyle", "object_remove", "relight"],
      preserves: ["camera_motion", "timing", "composition", "source_audio"],
      maxDurationSeconds: 30,
      maxKeyframes: 5
    };
    const transformationAdapter = createRunwayAleph2TransformationAdapter({
      runwayAdapter: runwayAleph2CloudAdapter,
      capabilities,
      validateOutputUrl: async raw => {
        try {
          const url = new URL(raw);
          return url.protocol === "https:" && !url.username && !url.password && !url.hash &&
            (!url.port || url.port === "443") && runwayOutputHosts.some(host => matchesHost(url.hostname, host));
        } catch { return false; }
      }
    });
    const composed = createNeonAleph2TransformationDependencies({
      assets: privateAssets.assets, sourceResolver, storage: neonStorage, adapter: transformationAdapter, authorizeJob, authorizeSubmit: authorizeTransformationSubmit
    });
    transformationDependencies = Object.freeze({
      ...composed,
      adapters: Object.freeze([transformationAdapter]),
      readiness: composed.readiness
    });
    adapters.push(runwayAleph2CloudAdapter);
  }

  if (adapters.length < 1) {
    throw new Error("Neon staging requires at least one explicitly configured, billing-capable video provider adapter.");
  }

  return Object.freeze({
    adapters: Object.freeze(adapters),
    storage: neonStorage,
    assets: privateAssets.assets,
    authorizeJob,
    transformationDependencies,
    readiness: Object.freeze({
      provider: adapters.length === 1 ? adapters[0].provider : "multi-provider",
      model: adapters.length === 1 ? adapters[0].model : null,
      providers: Object.freeze(adapters.map(adapter => Object.freeze({
        provider: adapter.provider, model: adapter.model,
        billing: adapter.provider === "fal" ? "fal-task-usage" : adapter.model === "aleph2" ? "runway-terminal-task-cost" : "runway-model-router-task-cost"
      }))),
      transformation: transformationDependencies?.readiness || Object.freeze({configured:false,ready:false}),
      storage: "neon-private",
      metadata: "supabase",
      billing: adapters.length === 1
        ? (adapters[0].provider === "fal" ? "fal-task-usage" : adapters[0].model === "aleph2" ? "runway-terminal-task-cost" : "runway-model-router-task-cost")
        : "provider-specific-task-cost"
    })
  });
}
