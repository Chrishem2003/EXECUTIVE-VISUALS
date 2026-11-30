import { createReplicateCloudVideoAdapter } from "./replicate-cloud-video-adapter.mjs";
import { createGoogleVeoCloudVideoAdapter } from "./google-veo-cloud-video-adapter.mjs";
import { createHeyGenAvatarVideoAdapter } from "./heygen-avatar-video-adapter.mjs";

const fail = (message, code) => Object.assign(new Error(message), { code });
const requested = (env, enabledKey, remoteKey) =>
  env[enabledKey] === "true" || env[remoteKey] === "true";

/**
 * Optional direct-provider adapters for the existing durable video worker.
 * This factory performs no provider requests. Every provider stays absent
 * unless its two independent enable/remote gates are explicitly true.
 * Exact rate-card settlement and owner-scoped output ingestion are mandatory.
 */
export function createAdditionalGovernedVideoAdapters({
  env = process.env,
  fetchImpl = globalThis.fetch,
  ingestOutputs,
  providerDependencies = {},
  timeoutMs = 30000
} = {}) {
  const adapters = [];

  const replicateRequested = requested(env, "REPLICATE_VIDEO_ENABLED", "REPLICATE_VIDEO_ALLOW_REMOTE");
  if (replicateRequested) {
    if (env.REPLICATE_VIDEO_ENABLED !== "true" || env.REPLICATE_VIDEO_ALLOW_REMOTE !== "true") {
      throw fail("Replicate requires both REPLICATE_VIDEO_ENABLED and REPLICATE_VIDEO_ALLOW_REMOTE.", "REPLICATE_VIDEO_REMOTE_DISABLED");
    }
    if (typeof providerDependencies.resolveReplicateActualCost !== "function") {
      throw fail("Replicate requires an exact-model, source-backed estimate and actual-cost resolver.", "REPLICATE_COST_RESOLVER_REQUIRED");
    }
    adapters.push(createReplicateCloudVideoAdapter({
      env, fetchImpl, ingestOutputs,
      resolveActualCost: providerDependencies.resolveReplicateActualCost,
      prepareInput: providerDependencies.prepareReplicateInput,
      timeoutMs: Math.min(timeoutMs, 30000)
    }));
  }

  const veoRequested = requested(env, "GOOGLE_VEO_VIDEO_ENABLED", "GOOGLE_VEO_VIDEO_ALLOW_REMOTE");
  if (veoRequested) {
    if (env.GOOGLE_VEO_VIDEO_ENABLED !== "true" || env.GOOGLE_VEO_VIDEO_ALLOW_REMOTE !== "true") {
      throw fail("Google Veo requires both GOOGLE_VEO_VIDEO_ENABLED and GOOGLE_VEO_VIDEO_ALLOW_REMOTE.", "GOOGLE_VEO_REMOTE_DISABLED");
    }
    const required = ["getGoogleVeoAccessToken", "resolveGoogleVeoGcsOutputUrl", "resolveGoogleVeoActualCost"];
    for (const key of required) if (typeof providerDependencies[key] !== "function") {
      throw fail("Google Veo is missing a required server-side identity, private-output or cost resolver: " + key, "GOOGLE_VEO_GOVERNANCE_REQUIRED");
    }
    adapters.push(createGoogleVeoCloudVideoAdapter({
      env, fetchImpl, ingestOutputs,
      getAccessToken: providerDependencies.getGoogleVeoAccessToken,
      resolveGcsOutputUrl: providerDependencies.resolveGoogleVeoGcsOutputUrl,
      resolveActualCost: providerDependencies.resolveGoogleVeoActualCost,
      timeoutMs: Math.min(timeoutMs, 30000)
    }));
  }

  const heygenRequested = requested(env, "HEYGEN_VIDEO_ENABLED", "HEYGEN_VIDEO_ALLOW_REMOTE");
  if (heygenRequested) {
    if (env.HEYGEN_VIDEO_ENABLED !== "true" || env.HEYGEN_VIDEO_ALLOW_REMOTE !== "true") {
      throw fail("HeyGen requires both HEYGEN_VIDEO_ENABLED and HEYGEN_VIDEO_ALLOW_REMOTE.", "HEYGEN_REMOTE_DISABLED");
    }
    if (typeof providerDependencies.resolveHeyGenActualCost !== "function" ||
        typeof providerDependencies.authorizeHeyGenAvatar !== "function") {
      throw fail("HeyGen requires a duration-based rate-card resolver and project-scoped avatar/voice consent verifier.", "HEYGEN_GOVERNANCE_REQUIRED");
    }
    adapters.push(createHeyGenAvatarVideoAdapter({
      env, fetchImpl, ingestOutputs,
      resolveActualCost: providerDependencies.resolveHeyGenActualCost,
      authorizeAvatar: providerDependencies.authorizeHeyGenAvatar,
      timeoutMs: Math.min(timeoutMs, 30000)
    }));
  }

  return Object.freeze(adapters);
}
