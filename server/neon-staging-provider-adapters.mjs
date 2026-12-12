import { createCloudAssetAuthorizer } from "./cloud-asset-auth.mjs";
import { createCloudAssetService } from "./cloud-asset-service.mjs";
import { createFfprobeVideoOutputValidator, createPrivateVideoOutputIngestor } from "./private-video-output-ingestion.mjs";
import { createFalVideoProviderAdapter } from "./fal-video-provider-registration.mjs";
import { createRunwayModelRouterVideoAdapter } from "./runway-model-router-video-adapter.mjs";
import { createRunwayCloudVideoAdapter } from "./runway-cloud-video-adapter.mjs";
import { createRunwayTaskActualCostResolver } from "./runway-task-actual-cost-resolver.mjs";
import { createRunwayAleph2InputResolver } from "./runway-aleph2-transformation-adapter.mjs";
import { createRunwaySourceAssetResolver } from "./runway-source-asset-resolver.mjs";
import { createNeonObjectStorage } from "./neon-object-storage.mjs";
import { resolveNeonStagingIdentity } from "./neon-staging-identity.mjs";

const ALEPH2_TRANSFORMATION_ADAPTER_ID = "runway:aleph2";
const ALEPH2_TRANSFORMATION_OPERATIONS = new Set([
  "execute", "submit", "poll", "download", "prepare_private_input",
  "publish_private_output", "visual_qa", "reconcile_actual_cost", "settle_customer_credits"
]);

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
  fetchImpl = globalThis.fetch,
  storage = null,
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

  const serviceRoleKey = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
  const bucket = env.NEON_STORAGE_BUCKET || "executive-visuals-media";
  if (bucket !== "executive-visuals-media") {
    throw new Error("Neon staging assets must use the canonical executive-visuals-media bucket until metadata and cleanup contracts support configurable buckets.");
  }
  const falRequested = Boolean(String(env.FAL_VIDEO_MODEL || "").trim() || env.FAL_KEY || env.FAL_BILLING_KEY);
  const runwayRouterRequested = env.RUNWAY_MODEL_ROUTER_ENABLED === "true";
  const runwayAleph2Requested = env.RUNWAY_ALEPH2_ENABLED === "true";
  const runwayApiKey = env.RUNWAY_API_KEY || env.RUNWAYML_API_SECRET;
  let runwayOutputHosts = [];
  if (runwayRouterRequested) {
    if (env.RUNWAY_VIDEO_ALLOW_REMOTE !== "true" || !String(env.RUNWAY_VIDEO_ROUTER_CONFIG || "").trim() ||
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
    if (env.RUNWAY_ALEPH2_ALLOW_REMOTE !== "true" || env.RUNWAY_WORKSPACE_USAGE_ENABLED !== "true" ||
        !String(runwayApiKey || "").trim()) {
      throw new Error("Runway Aleph 2.0 requires its explicit remote gate, linked-workspace usage billing and server-side API key.");
    }
    const hosts = String(env.RUNWAY_ALEPH2_OUTPUT_HOSTS || "").split(",").map(value => value.trim()).filter(Boolean);
    if (hosts.length < 1 || hosts.length > 100 ||
        hosts.some(host => !/^(?:\*\.)?[a-z0-9.-]{1,253}$/i.test(host))) {
      throw new Error("Runway Aleph 2.0 output ingestion requires an explicit bounded RUNWAY_ALEPH2_OUTPUT_HOSTS allowlist.");
    }
    runwayOutputHosts.push(...hosts);
  }
  runwayOutputHosts = [...new Set(runwayOutputHosts)];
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
    adapters.push(createFalVideoProviderAdapter({
      env, fetchImpl, ingestOutputs
    }));
  }
  let sourceResolver = null;
  if (runwayRouterRequested || runwayAleph2Requested) {
    sourceResolver = createRunwaySourceAssetResolver({
      assets: privateAssets.assets, storage: privateAssets.storage, fetchImpl, supabaseUrl: env.SUPABASE_URL,
      storageProvider: "neon", neonEndpoint: env.NEON_STORAGE_ENDPOINT,
      neonBucket: bucket, ffprobePath, maxBytes: maxBytesPerOutput, timeoutMs
    });
  }
  if (runwayRouterRequested) {
    adapters.push(createRunwayModelRouterVideoAdapter({
      configId: env.RUNWAY_VIDEO_ROUTER_CONFIG,
      apiKey: runwayApiKey,
      enabled: true, allowRemote: true, fetchImpl,
      prepareInput: sourceResolver.prepare,
      ingestOutputs, timeoutMs: Math.min(timeoutMs, 30000)
    }));
  }
  let transformation = null;
  if (runwayAleph2Requested) {
    const taskBilling = createRunwayTaskActualCostResolver({
      apiKey: runwayApiKey, enabled: true, fetchImpl, timeoutMs: Math.min(timeoutMs, 15000)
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

  const authorizeJob = async ({ ownerId, projectId, adapterId, operation } = {}) => {
    if (!runwayAleph2Requested || adapterId !== ALEPH2_TRANSFORMATION_ADAPTER_ID ||
        !ALEPH2_TRANSFORMATION_OPERATIONS.has(operation) ||
        typeof ownerId !== "string" || typeof projectId !== "string" || !projectId.trim()) return false;
    try {
      return await authorizeAsset({ ownerId, projectId, action: "write" }) === true;
    } catch {
      return false;
    }
  };
  const authorizeSubmit = async ({ ownerId, projectId, adapterId, operation } = {}) => {
    if (!runwayAleph2Requested || adapterId !== ALEPH2_TRANSFORMATION_ADAPTER_ID || operation !== "submit" ||
        env.RUNWAY_ALEPH2_ALLOW_REMOTE !== "true" || env.RUNWAY_WORKSPACE_USAGE_ENABLED !== "true" ||
        typeof ownerId !== "string" || typeof projectId !== "string" || !projectId.trim()) return false;
    try {
      return await authorizeAsset({ ownerId, projectId, action: "write" }) === true;
    } catch {
      return false;
    }
  };

  return Object.freeze({
    adapters: Object.freeze(adapters),
    storage: neonStorage,
    assets: privateAssets.assets,
    authorizeJob,
    authorizeSubmit,
    transformation,
    readiness: Object.freeze({
      provider: adapters.length === 1 ? adapters[0].provider : adapters.length === 0 && transformation ? "runway" : "multi-provider",
      model: adapters.length === 1 ? adapters[0].model : adapters.length === 0 && transformation ? "aleph2" : null,
      providers: Object.freeze([
        ...adapters.map(adapter => Object.freeze({
          provider: adapter.provider, model: adapter.model,
          billing: adapter.provider === "fal" ? "fal-task-usage" : "runway-model-router-task-cost"
        })),
        ...(transformation ? [Object.freeze({provider:"runway",model:"aleph2",billing:"runway-linked-workspace-task-usage"})] : [])
      ]),
      storage: "neon-private",
      metadata: "supabase",
      billing: adapters.length === 1
        ? (adapters[0].provider === "fal" ? "fal-task-usage" : "runway-model-router-task-cost")
        : adapters.length === 0 && transformation ? "runway-linked-workspace-task-usage" : "provider-specific-task-cost"
    })
  });
}
