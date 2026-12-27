import { createNeonVeoReferenceImageResolver } from "./neon-veo-reference-image-resolver.mjs";
import { createCloudAssetAuthorizer } from "./cloud-asset-auth.mjs";
import { createCloudAssetService } from "./cloud-asset-service.mjs";
import { createFfprobeVideoOutputValidator, createPrivateVideoOutputIngestor } from "./private-video-output-ingestion.mjs";
import { createFalVideoProviderAdapter } from "./fal-video-provider-registration.mjs";
import { createRunwayModelRouterVideoAdapter } from "./runway-model-router-video-adapter.mjs";
import { createRunwayCloudVideoAdapter } from "./runway-cloud-video-adapter.mjs";
import { createRunwayTaskActualCostResolver } from "./runway-task-actual-cost-resolver.mjs";
import { createRunwayAleph2InputResolver } from "./runway-aleph2-transformation-adapter.mjs";
import { createRunwaySourceAssetResolver } from "./runway-source-asset-resolver.mjs";
import { createNeonCampaignProviderAssetRepository } from "./neon-campaign-provider-asset-repository.mjs";
import { createNeonObjectStorage } from "./neon-object-storage.mjs";
import { createGoogleVeoCloudVideoAdapter } from "./google-veo-cloud-video-adapter.mjs";
import { createGoogleCloudWorkloadIdentity } from "./google-cloud-workload-identity.mjs";
import { createHeyGenAvatarVideoAdapter } from "./heygen-avatar-video-adapter.mjs";
import { createReplicateCloudVideoAdapter } from "./replicate-cloud-video-adapter.mjs";
import { createNeonWorkflowProviderActualCostResolver } from "./neon-workflow-provider-cost-estimator.mjs";

/**
 * Pure, non-network readiness probe for the Runway workflow capability. The
 * authenticated API may use this boolean without constructing provider
 * adapters or retaining provider/storage credentials; the dedicated worker
 * still constructs and validates the actual adapter registry.
 */
export function isNeonStagingRunwayWorkflowAdapterConfigured({env=process.env}={}){
 if(env.NEON_STAGING_RUNTIME_ENABLED!=="true"||env.NEON_STAGING_BRANCH_NAME!=="executive-visuals-staging"||
  env.CLOUD_VIDEO_WORKER_ENABLED!=="true"||env.VIDEO_GATEWAY_ENABLED!=="true"||
  env.VIDEO_GATEWAY_ALLOW_REMOTE!=="true"||env.RUNWAY_MODEL_ROUTER_ENABLED!=="true"||
  env.RUNWAY_VIDEO_ALLOW_REMOTE!=="true"||String(env.CLOUD_MEDIA_STORAGE_PROVIDER||"").toLowerCase()!=="neon"||
  !env.SUPABASE_URL||!(env.SUPABASE_SECRET_KEY||env.SUPABASE_SERVICE_ROLE_KEY)||
  !env.NEON_STORAGE_ENDPOINT||!env.NEON_STORAGE_REGION||!env.NEON_STORAGE_ACCESS_KEY_ID||
  !env.NEON_STORAGE_SECRET_ACCESS_KEY||env.NEON_STORAGE_BUCKET!=="executive-visuals-media"||!String(env.RUNWAY_VIDEO_ROUTER_CONFIG||"").trim()||
  !Number.isSafeInteger(Number(env.RUNWAY_VIDEO_ROUTER_MAX_CREDITS_PER_GENERATION))||Number(env.RUNWAY_VIDEO_ROUTER_MAX_CREDITS_PER_GENERATION)<=0||
  !String(env.RUNWAY_API_KEY||env.RUNWAYML_API_SECRET||"").trim())return false;
 if(!/^[a-z][a-z0-9_-]{0,63}$/.test(String(env.RUNWAY_VIDEO_ROUTER_CONFIG||"").trim()))return false;
 const hosts=String(env.RUNWAY_OUTPUT_HOSTS||"").split(",").map(value=>value.trim()).filter(Boolean);
 return hosts.length>0&&hosts.length<=100&&hosts.every(host=>/^(?:\*\.)?[a-z0-9.-]{1,253}$/i.test(host));
}

/**
 * Build the production-shaped Neon staging provider registry.
 *
 * FAL uses its exact-model billing ledger. Runway Model Router uses the
 * completed task's realized cost.credits receipt and durably records the
 * selected model in submission metadata. Both share the same owner-scoped
 * private source resolver and hardened output ingestion. Construction performs
 * no provider or storage requests.
 */
export function createNeonStagingProviderAdapters({
  env = process.env,
  workflowOnly = false,
  fetchImpl = globalThis.fetch,
  storage = null,
  ffprobePath = env.FFPROBE_PATH || "ffprobe",
  allowedOutputHosts = ["fal.media", "*.fal.media"],
  maxBytesPerOutput = 250 * 1024 * 1024,
  maxTotalBytes = 500 * 1024 * 1024,
  timeoutMs = 30000,
  authorizeAvatar = null,
  authorizeAsset: authorizeAssetOverride = null,
  getGoogleAccessToken = null,
  resolveGcsOutputUrl = null,
  getWorkflowAssets = null
} = {}) {
  if (env.NEON_STAGING_RUNTIME_ENABLED !== "true" ||
      env.NEON_STAGING_BRANCH_NAME !== "executive-visuals-staging") {
    throw new Error("Neon staging provider adapters require the explicitly enabled executive-visuals-staging runtime.");
  }
  if (workflowOnly !== true && workflowOnly !== false) {
    throw new Error("Neon provider workflowOnly mode must be an explicit boolean.");
  }
  if ((workflowOnly !== true && env.CLOUD_VIDEO_WORKER_ENABLED !== "true") ||
      env.VIDEO_GATEWAY_ENABLED !== "true" ||
      env.VIDEO_GATEWAY_ALLOW_REMOTE !== "true") {
    throw new Error(workflowOnly
      ? "Neon workflow video providers require explicit gateway and remote-execution gates."
      : "Neon video execution requires explicit worker, gateway and remote-execution gates.");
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
  const runwayAleph2Requested = env.RUNWAY_ALEPH2_ENABLED === "true";
  const runwayApiKey = env.RUNWAY_API_KEY || env.RUNWAYML_API_SECRET;
  // Snapshot the execution gates at adapter construction. Provider helpers may
  // retain or normalize their config, but submission authorization must be
  // evaluated against the exact validated startup configuration, not a mutable
  // caller-owned environment object.
  const aleph2SubmissionGatesReady = () =>
    env.NEON_VIDEO_TRANSFORMATION_WORKER_ENABLED === "true" &&
    env.RUNWAY_ALEPH2_ENABLED === "true" &&
    env.RUNWAY_ALEPH2_ALLOW_REMOTE === "true" &&
    env.RUNWAY_API_USAGE_ENABLED === "true" &&
    env.VIDEO_GATEWAY_ENABLED === "true" &&
    env.VIDEO_GATEWAY_ALLOW_REMOTE === "true";
  const veoRequested = env.GOOGLE_VEO_VIDEO_ENABLED === "true";
  const heygenRequested = env.HEYGEN_VIDEO_ENABLED === "true";
  const replicateRequested = env.REPLICATE_VIDEO_ENABLED === "true";
  const resolveProviderActualCost=createNeonWorkflowProviderActualCostResolver();
  let runwayOutputHosts = [];
  if (runwayRouterRequested) {
    if (env.RUNWAY_VIDEO_ALLOW_REMOTE !== "true" || !String(env.RUNWAY_VIDEO_ROUTER_CONFIG || "").trim() ||
        !Number.isSafeInteger(Number(env.RUNWAY_VIDEO_ROUTER_MAX_CREDITS_PER_GENERATION)) || Number(env.RUNWAY_VIDEO_ROUTER_MAX_CREDITS_PER_GENERATION) <= 0 ||
        !String(runwayApiKey || "").trim()) {
      throw new Error("Runway Model Router requires its explicit remote gate, router configuration ID and server-side API key.");
    }
    const hosts = String(env.RUNWAY_OUTPUT_HOSTS || "").split(",").map(value => value.trim()).filter(Boolean);
    if (hosts.length < 1 || hosts.length > 100 ||
        hosts.some(host => !/^(?:\*\.)?[a-z0-9.-]{1,253}$/i.test(host))) {
      throw new Error("Runway output ingestion requires an explicit bounded RUNWAY_OUTPUT_HOSTS allowlist.");
    }
    runwayOutputHosts.push(...hosts);
  }
  if (runwayAleph2Requested) {
    if (env.RUNWAY_ALEPH2_ALLOW_REMOTE !== "true" || env.RUNWAY_API_USAGE_ENABLED !== "true" ||
        !String(runwayApiKey || "").trim()) {
      throw new Error("Runway Aleph 2.0 requires its explicit remote gate, API-project tagged usage reconciliation and server-side API key.");
    }
    const hosts = String(env.RUNWAY_ALEPH2_OUTPUT_HOSTS || "").split(",").map(value => value.trim()).filter(Boolean);
    if (hosts.length < 1 || hosts.length > 100 ||
        hosts.some(host => !/^(?:\*\.)?[a-z0-9.-]{1,253}$/i.test(host))) {
      throw new Error("Runway Aleph 2.0 output ingestion requires an explicit bounded RUNWAY_ALEPH2_OUTPUT_HOSTS allowlist.");
    }
    runwayOutputHosts.push(...hosts);
  }
  runwayOutputHosts = [...new Set(runwayOutputHosts)];
  if (runwayOutputHosts.length > 100) throw new Error("Combined Runway output ingestion allowlist cannot exceed 100 hosts.");
  let googleAccessTokenResolver = getGoogleAccessToken;
  let gcsOutputUrlResolver = resolveGcsOutputUrl;
  if (veoRequested) {
    if (env.GOOGLE_VEO_VIDEO_ALLOW_REMOTE !== "true") {
      throw new Error("Google Veo requires its explicit remote-execution gate.");
    }
    if (typeof googleAccessTokenResolver !== "function" || typeof gcsOutputUrlResolver !== "function") {
      if (env.GOOGLE_CLOUD_WORKLOAD_IDENTITY_ENABLED !== "true") {
        throw new Error("Google Veo requires injected workload identity and private GCS signed-output resolvers, or the explicit metadata-server workload identity gate.");
      }
      const identity = createGoogleCloudWorkloadIdentity({
        outputStorageUri: env.GOOGLE_VEO_OUTPUT_GCS_URI,
        serviceAccountEmail: env.GOOGLE_CLOUD_SERVICE_ACCOUNT_EMAIL || "",
        expectedProjectId: env.GOOGLE_CLOUD_PROJECT_ID || "",
        expectedLocation: env.GOOGLE_CLOUD_LOCATION || "us-central1",
        expectedModel: env.GOOGLE_VEO_MODEL || "veo-3.1-generate-001",
        fetchImpl, timeoutMs: Math.min(timeoutMs, 15000)
      });
      googleAccessTokenResolver = identity.getAccessToken;
      gcsOutputUrlResolver = identity.resolveGcsOutputUrl;
    }
    if (typeof googleAccessTokenResolver !== "function" || typeof gcsOutputUrlResolver !== "function") {
      throw new Error("Google Veo workload identity and private GCS signed-output resolvers are required.");
    }
  }
  if (heygenRequested && (env.HEYGEN_VIDEO_ALLOW_REMOTE !== "true" || typeof authorizeAvatar !== "function")) {
    throw new Error("HeyGen requires its explicit remote gate and a project-scoped likeness/voice-consent authorizer.");
  }
  let veoOutputHosts = [];
  if (veoRequested) {
    veoOutputHosts = String(env.GOOGLE_VEO_OUTPUT_HOSTS || "storage.googleapis.com").split(",").map(value => value.trim()).filter(Boolean);
    if (!veoOutputHosts.length || veoOutputHosts.length > 100 || veoOutputHosts.some(host => !/^[a-z0-9.-]{1,253}$/i.test(host))) {
      throw new Error("Google Veo private output ingestion requires a bounded HTTPS host allowlist.");
    }
  }
  let heygenOutputHosts = [];
  let replicateOutputHosts = [];
  if (replicateRequested) {
    if (env.REPLICATE_VIDEO_ALLOW_REMOTE !== "true") throw new Error("Replicate requires its explicit remote-execution gate.");
    replicateOutputHosts = String(env.REPLICATE_OUTPUT_HOSTS || "replicate.delivery").split(",").map(value => value.trim()).filter(Boolean);
    if (!replicateOutputHosts.length || replicateOutputHosts.length > 100 || replicateOutputHosts.some(host => !/^[a-z0-9.-]{1,253}$/i.test(host))) {
      throw new Error("Replicate private output ingestion requires a bounded HTTPS host allowlist.");
    }
  }
  if (heygenRequested) {
    heygenOutputHosts = String(env.HEYGEN_OUTPUT_HOSTS || "").split(",").map(value => value.trim()).filter(Boolean);
    if (!heygenOutputHosts.length || heygenOutputHosts.length > 100 || heygenOutputHosts.some(host => !/^[a-z0-9.-]{1,253}$/i.test(host))) {
      throw new Error("HeyGen private output ingestion requires a bounded HTTPS host allowlist.");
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
  const authorizeAsset = authorizeAssetOverride || createCloudAssetAuthorizer({
    url: env.SUPABASE_URL, serviceRoleKey, fetchImpl,
    timeoutMs: Math.min(timeoutMs, 8000)
  });
  if (typeof authorizeAsset !== "function") {
    throw new Error("Neon staging provider adapters require a trusted server-side asset authorizer.");
  }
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
    allowedHosts: [...new Set([...allowedOutputHosts, ...runwayOutputHosts, ...veoOutputHosts, ...heygenOutputHosts, ...replicateOutputHosts])],
    validateMedia,
    timeoutMs,
    maxBytesPerOutput,
    maxTotalBytes
  });
  const ingestOutputs = args => outputIngestor.ingest(args);
  const resolveVeoReferenceImageDataUrl = veoRequested ? createNeonVeoReferenceImageResolver({
    assets: privateAssets.assets, fetchImpl, storageHost: new URL(env.NEON_STORAGE_ENDPOINT).hostname,
    maxBytes: 10 * 1024 * 1024, timeoutMs: Math.min(timeoutMs, 10000)
  }) : null;
  const adapters = [];
  if (falRequested) {
    adapters.push(createFalVideoProviderAdapter({
      env, fetchImpl, ingestOutputs
    }));
  }
  if (replicateRequested) {
    adapters.push(createReplicateCloudVideoAdapter({
      model: env.REPLICATE_VIDEO_MODEL,
      version: env.REPLICATE_VIDEO_VERSION,
      apiToken: env.REPLICATE_API_TOKEN,
      enabled: true,
      allowRemote: true,
      webhookUrl: env.REPLICATE_WEBHOOK_URL || "",
      outputHosts: replicateOutputHosts,
      fetchImpl,
      ingestOutputs,
      resolveActualCost: resolveProviderActualCost,
      timeoutMs
    }));
  }
  if (veoRequested) {
    const model = env.GOOGLE_VEO_MODEL || "veo-3.1-generate-001";
    const cost = resolveProviderActualCost;
    adapters.push(createGoogleVeoCloudVideoAdapter({
      projectId: env.GOOGLE_CLOUD_PROJECT_ID, location: env.GOOGLE_CLOUD_LOCATION || "us-central1",
      model, outputStorageUri: env.GOOGLE_VEO_OUTPUT_GCS_URI, enabled: true, allowRemote: true,
      getAccessToken: googleAccessTokenResolver, resolveGcsOutputUrl: gcsOutputUrlResolver,
      resolveActualCost: cost, ingestOutputs, resolveReferenceImageDataUrl: resolveVeoReferenceImageDataUrl, fetchImpl, outputHosts: veoOutputHosts, timeoutMs
    }));
  }
  if (heygenRequested) {
    const models = [...new Set(String(env.HEYGEN_VIDEO_MODELS || env.HEYGEN_VIDEO_MODEL || "avatar-iv")
      .split(",").map(value => value.trim()).filter(Boolean))];
    if (models.length < 1 || models.length > 3 || models.some(model => !["avatar-v3","avatar-iv","avatar-v"].includes(model))) {
      throw new Error("HeyGen model configuration must select supported avatar-v3, avatar-iv and/or avatar-v models.");
    }
    const cost = resolveProviderActualCost;
    for (const model of models) {
      adapters.push(createHeyGenAvatarVideoAdapter({
        apiKey: env.HEYGEN_API_KEY, model, enabled: true, allowRemote: true,
        fetchImpl, ingestOutputs, resolveActualCost: cost, authorizeAvatar,
        outputHosts: heygenOutputHosts, timeoutMs
      }));
    }
  }
  let sourceResolver = null;
  if (runwayRouterRequested || runwayAleph2Requested) {
    const campaignAssets = typeof getWorkflowAssets === "function" ? Object.freeze({
      campaignRegistryBacked: true,
      async get(args) {
        const workflowAssets = getWorkflowAssets();
        if (!workflowAssets) throw Object.assign(new Error("Neon workflow asset registry is not available to the provider worker."), {code:"CAMPAIGN_PROVIDER_ASSET_BRIDGE_NOT_READY"});
        return createNeonCampaignProviderAssetRepository({workflowAssets,providerAssets:privateAssets.assets}).get(args);
      },
      async createSignedUrl(args) {
        const workflowAssets = getWorkflowAssets();
        if (!workflowAssets) throw Object.assign(new Error("Neon workflow asset registry is not available to the provider worker."), {code:"CAMPAIGN_PROVIDER_ASSET_BRIDGE_NOT_READY"});
        return createNeonCampaignProviderAssetRepository({workflowAssets,providerAssets:privateAssets.assets}).createSignedUrl(args);
      }
    }) : privateAssets.assets;
    sourceResolver = createRunwaySourceAssetResolver({
      assets: campaignAssets, storage: privateAssets.storage, fetchImpl, supabaseUrl: env.SUPABASE_URL,
      storageProvider: "neon", neonEndpoint: env.NEON_STORAGE_ENDPOINT,
      neonBucket: bucket, ffprobePath, maxBytes: maxBytesPerOutput, timeoutMs
    });
  }
  if (runwayRouterRequested) {
    adapters.push(createRunwayModelRouterVideoAdapter({
      configId: env.RUNWAY_VIDEO_ROUTER_CONFIG,
      apiKey: runwayApiKey,
      enabled: true, allowRemote: true, fetchImpl,
      expectedPriceCeilingCredits: env.RUNWAY_VIDEO_ROUTER_MAX_CREDITS_PER_GENERATION,
      prepareInput: sourceResolver.prepare,
      ingestOutputs, timeoutMs: Math.min(timeoutMs, 30000)
    }));
  }
  let transformation = null;
  if (runwayAleph2Requested) {
    const taskBilling = createRunwayTaskActualCostResolver({
      apiKey: runwayApiKey, enabled: env.RUNWAY_API_USAGE_ENABLED === "true", fetchImpl, timeoutMs: Math.min(timeoutMs, 15000)
    });
    const runwayAdapter = createRunwayCloudVideoAdapter({
      model: "aleph2", apiKey: runwayApiKey, enabled: true, allowRemote: true, fetchImpl,
      prepareInput: createRunwayAleph2InputResolver(), ingestOutputs,
      resolveActualCost: taskBilling, assertActualCostReady: taskBilling.assertAvailable,
      timeoutMs: Math.min(timeoutMs, 30000)
    });
    const validateOutputUrl = async value => {
      let url; try { url = new URL(value); } catch { return false; }
      if (url.protocol !== "https:" || url.username || url.password || url.hash || url.port) return false;
      return runwayOutputHosts.some(entry => {
        const host = entry.toLowerCase();
        return host.startsWith("*.") ? url.hostname.toLowerCase().endsWith(host.slice(1)) :
          url.hostname.toLowerCase() === host;
      });
    };
    transformation = Object.freeze({ runwayAdapter, sourceResolver, validateOutputUrl });
  }
  if (adapters.length < 1 && !transformation) {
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

  // Submission authorization is intentionally a separate decision from job
  // authorization. It is scoped to the one supported transformation adapter
  // and rechecks the owner/project write permission immediately before spend.
  const authorizeSubmit = async ({ ownerId, projectId, adapterId, operation } = {}) => {
    const isUuid = value => typeof value === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
    if (operation !== "submit" || adapterId !== "runway:aleph2" ||
        !aleph2SubmissionGatesReady() || !isUuid(ownerId) || !isUuid(projectId)) return false;
    try {
      return await authorizeAsset({ ownerId, projectId, action: "write" }) === true;
    } catch {
      return false;
    }
  };

  const adapterReadiness = adapters.map(adapter => Object.freeze({
    provider: adapter.provider, model: adapter.model,
    billing: adapter.provider === "fal" ? "fal-task-usage" :
      adapter.provider === "runway" ? "runway-model-router-task-cost" :
      adapter.provider === "google-veo" ? "google-veo-verified-rate-card-and-task-usage" :
      adapter.provider === "heygen" ? "heygen-verified-rate-card-and-task-usage" :
      adapter.provider === "replicate" ? "replicate-verified-rate-card-and-task-runtime" : "provider-specific-task-cost"
  }));
  const transformationReadiness = transformation
    ? [Object.freeze({ provider: "runway", model: "aleph2", billing: "runway-api-tagged-task-usage" })]
    : [];
  const providerReadiness = Object.freeze([...adapterReadiness, ...transformationReadiness]);
  const soleProvider = providerReadiness.length === 1 ? providerReadiness[0] : null;
  return Object.freeze({
    adapters: Object.freeze(adapters),
    transformation,
    storage: neonStorage,
    assets: privateAssets.assets,
    authorizeJob,
    authorizeSubmit,
    readiness: Object.freeze({
      provider: soleProvider?.provider || (providerReadiness.length ? "multi-provider" : "none"),
      model: soleProvider?.model || null,
      providers: providerReadiness,
      transformationSubmissionAuthorization: aleph2SubmissionGatesReady() ? "enabled" : "disabled",
      storage: "neon-private",
      metadata: "supabase",
      billing: soleProvider?.billing || "provider-specific-task-cost"
    })
  });
}
