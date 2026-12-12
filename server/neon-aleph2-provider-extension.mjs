import { createFfprobeVideoOutputValidator, createPrivateVideoOutputIngestor } from "./private-video-output-ingestion.mjs";
import { createRunwayCloudVideoAdapter } from "./runway-cloud-video-adapter.mjs";
import { createRunwayTaskActualCostResolver } from "./runway-task-actual-cost-resolver.mjs";
import { createRunwayAleph2InputResolver } from "./runway-aleph2-transformation-adapter.mjs";
import { createRunwaySourceAssetResolver } from "./runway-source-asset-resolver.mjs";

function boundedHosts(value, label) {
  const hosts = String(value || "").split(",").map(item => item.trim()).filter(Boolean);
  if (hosts.length < 1 || hosts.length > 100 ||
      hosts.some(host => !/^(?:\*\.)?[a-z0-9.-]{1,253}$/i.test(host))) {
    throw new Error(label + " requires an explicit bounded output-host allowlist.");
  }
  return [...new Set(hosts)];
}

/**
 * Add the opt-in Aleph 2.0 transformation boundary to the existing Neon
 * provider registry without replacing its FAL, Runway Router or Luma adapters.
 * Construction is local; provider usage readiness is checked by the worker
 * dependency factory before it claims any transformation job.
 */
export function extendNeonProviderWithAleph2({
  env = process.env, fetchImpl = globalThis.fetch, provider,
  timeoutMs = 30000, maxBytes = 250 * 1024 * 1024, ffprobePath = env.FFPROBE_PATH || "ffprobe"
} = {}) {
  if (!provider || typeof provider !== "object" || Array.isArray(provider)) {
    throw new Error("Aleph 2.0 provider extension requires a provider registry object.");
  }
  if (env.RUNWAY_ALEPH2_ENABLED !== "true") return provider;
  if (!provider.assets || !provider.storage ||
      typeof provider.authorizeJob !== "function" || typeof fetchImpl !== "function") {
    throw new Error("Enabled Aleph 2.0 requires the existing private asset, storage and authorization boundaries.");
  }
  const apiKey = String(env.RUNWAY_API_KEY || env.RUNWAYML_API_SECRET || "").trim();
  if (env.RUNWAY_ALEPH2_ALLOW_REMOTE !== "true" ||
      env.RUNWAY_WORKSPACE_USAGE_ENABLED !== "true" ||
      env.VIDEO_GATEWAY_ENABLED !== "true" ||
      env.VIDEO_GATEWAY_ALLOW_REMOTE !== "true" || !apiKey) {
    throw new Error("Aleph 2.0 requires the explicit remote gate, linked-workspace usage billing and a server-side Runway key.");
  }
  const hosts = boundedHosts(env.RUNWAY_ALEPH2_OUTPUT_HOSTS, "Aleph 2.0");
  const sourceResolver = createRunwaySourceAssetResolver({
    assets: provider.assets, storage: provider.storage, fetchImpl,
    supabaseUrl: env.SUPABASE_URL, storageProvider: "neon",
    neonEndpoint: env.NEON_STORAGE_ENDPOINT,
    neonBucket: env.NEON_STORAGE_BUCKET || "executive-visuals-media",
    ffprobePath, maxBytes, timeoutMs
  });
  const outputIngestor = createPrivateVideoOutputIngestor({
    assets: provider.assets, allowedHosts: hosts,
    validateMedia: createFfprobeVideoOutputValidator({ ffprobePath, timeoutMs: Math.min(timeoutMs, 15000) }),
    timeoutMs, maxBytesPerOutput: maxBytes, maxTotalBytes: maxBytes
  });
  const taskBilling = createRunwayTaskActualCostResolver({
    apiKey, enabled: true, fetchImpl, timeoutMs: Math.min(timeoutMs, 15000)
  });
  const runwayAdapter = createRunwayCloudVideoAdapter({
    model: "aleph2", apiKey, enabled: true, allowRemote: true, fetchImpl,
    prepareInput: createRunwayAleph2InputResolver(),
    ingestOutputs: args => outputIngestor.ingest(args),
    resolveActualCost: taskBilling,
    assertActualCostReady: taskBilling.assertAvailable,
    timeoutMs: Math.min(timeoutMs, 30000)
  });
  const validateOutputUrl = async value => {
    let url;
    try { url = new URL(value); } catch { return false; }
    if (url.protocol !== "https:" || url.username || url.password || url.hash || url.port) return false;
    return hosts.some(entry => entry.startsWith("*.")
      ? url.hostname.toLowerCase().endsWith(entry.slice(1).toLowerCase())
      : url.hostname.toLowerCase() === entry.toLowerCase());
  };
  const transformation = Object.freeze({ runwayAdapter, sourceResolver, validateOutputUrl });
  const authorizeSubmit = async context => {
    if (env.RUNWAY_ALEPH2_ALLOW_REMOTE !== "true" ||
        env.RUNWAY_WORKSPACE_USAGE_ENABLED !== "true") return false;
    return await provider.authorizeJob(context) === true;
  };
  return Object.freeze({ ...provider, transformation, authorizeSubmit });
}
