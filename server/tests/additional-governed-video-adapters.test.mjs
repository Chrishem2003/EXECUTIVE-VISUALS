import test from "node:test";
import assert from "node:assert/strict";
import { createAdditionalGovernedVideoAdapters } from "../additional-governed-video-adapters.mjs";

test("additional provider adapters remain absent when all provider gates are off", () => {
  assert.deepEqual(createAdditionalGovernedVideoAdapters({
    env: {}, fetchImpl: async () => { throw new Error("network must not be called"); },
    ingestOutputs: async () => { throw new Error("ingestion must not be called"); }
  }), []);
});

test("Replicate cannot be registered with only one remote gate", () => {
  assert.throws(() => createAdditionalGovernedVideoAdapters({
    env: { REPLICATE_VIDEO_ALLOW_REMOTE: "true" },
    fetchImpl: async () => {}, ingestOutputs: async () => {},
    providerDependencies: {}
  }), { code: "REPLICATE_VIDEO_REMOTE_DISABLED" });
});

test("Replicate requires authoritative pricing and settlement before registration", () => {
  assert.throws(() => createAdditionalGovernedVideoAdapters({
    env: {
      REPLICATE_VIDEO_ENABLED: "true", REPLICATE_VIDEO_ALLOW_REMOTE: "true",
      REPLICATE_VIDEO_MODEL: "owner/model", REPLICATE_VIDEO_VERSION: "a".repeat(64),
      REPLICATE_API_TOKEN: "test-token"
    },
    fetchImpl: async () => {}, ingestOutputs: async () => {},
    providerDependencies: {}
  }), { code: "REPLICATE_COST_RESOLVER_REQUIRED" });
});

test("Google Veo cannot register without private identity, output and cost resolvers", () => {
  assert.throws(() => createAdditionalGovernedVideoAdapters({
    env: {
      GOOGLE_VEO_VIDEO_ENABLED: "true", GOOGLE_VEO_VIDEO_ALLOW_REMOTE: "true",
      GOOGLE_CLOUD_PROJECT: "staging-project", GOOGLE_VEO_OUTPUT_GCS_URI: "gs://private-bucket/outputs"
    },
    fetchImpl: async () => {}, ingestOutputs: async () => {},
    providerDependencies: {}
  }), { code: "GOOGLE_VEO_GOVERNANCE_REQUIRED" });
});

test("HeyGen cannot register without actual-cost and avatar-consent verification", () => {
  assert.throws(() => createAdditionalGovernedVideoAdapters({
    env: {
      HEYGEN_VIDEO_ENABLED: "true", HEYGEN_VIDEO_ALLOW_REMOTE: "true",
      HEYGEN_API_KEY: "test-key", HEYGEN_OUTPUT_HOSTS: "files.heygen.ai"
    },
    fetchImpl: async () => {}, ingestOutputs: async () => {},
    providerDependencies: {}
  }), { code: "HEYGEN_GOVERNANCE_REQUIRED" });
});
