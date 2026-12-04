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

test("Replicate accepts the existing REPLICATE_API_KEY staging secret alias", () => {
  const adapters = createAdditionalGovernedVideoAdapters({
    env: {
      REPLICATE_VIDEO_ENABLED: "true", REPLICATE_VIDEO_ALLOW_REMOTE: "true",
      REPLICATE_VIDEO_MODEL: "owner/model", REPLICATE_VIDEO_VERSION: "c".repeat(64),
      REPLICATE_API_KEY: "test-token"
    },
    fetchImpl: async () => { throw new Error("provider network must not run during construction"); },
    ingestOutputs: async () => {},
    providerDependencies: {
      resolveReplicateActualCost: async () => ({
        available: true, estimatedUsd: 1, currency: "USD", pricingVersion: "replicate-test-v1"
      })
    }
  });
  assert.deepEqual(adapters.map(adapter => adapter.provider), ["replicate"]);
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

test("registers Replicate, direct Veo and HeyGen when every server-side governance dependency is injected",()=>{
 const env={
  REPLICATE_VIDEO_ENABLED:"true",REPLICATE_VIDEO_ALLOW_REMOTE:"true",
  REPLICATE_VIDEO_MODEL:"owner/video-model",REPLICATE_VIDEO_VERSION:"b".repeat(64),
  REPLICATE_API_TOKEN:"replicate-test-token",
  GOOGLE_VEO_VIDEO_ENABLED:"true",GOOGLE_VEO_VIDEO_ALLOW_REMOTE:"true",
  GOOGLE_CLOUD_PROJECT:"staging-project",GOOGLE_CLOUD_LOCATION:"us-central1",
  GOOGLE_VEO_MODEL:"veo-3.1-generate-001",GOOGLE_VEO_OUTPUT_GCS_URI:"gs://private-bucket/outputs",
  HEYGEN_VIDEO_ENABLED:"true",HEYGEN_VIDEO_ALLOW_REMOTE:"true",
  HEYGEN_API_KEY:"heygen-test-key",HEYGEN_VIDEO_MODEL:"avatar-iv",HEYGEN_OUTPUT_HOSTS:"files.heygen.ai"
 };
 const dependencies={
  resolveReplicateActualCost:async()=>({available:true,estimatedUsd:1,currency:"USD",pricingVersion:"replicate-test-v1"}),
  getGoogleVeoAccessToken:async()=>"test-access-token",
  resolveGoogleVeoGcsOutputUrl:async()=> "https://storage.googleapis.com/private-bucket/output.mp4",
  resolveGoogleVeoActualCost:async()=>({available:true,estimatedUsd:1,currency:"USD",pricingVersion:"veo-test-v1"}),
  resolveHeyGenActualCost:async()=>({available:true,estimatedUsd:1,currency:"USD",pricingVersion:"heygen-test-v1"}),
  authorizeHeyGenAvatar:async()=>({authorized:true,consentVerified:true})
 };
 const adapters=createAdditionalGovernedVideoAdapters({
  env,fetchImpl:async()=>{throw new Error("provider network must not run during construction");},
  ingestOutputs:async()=>{throw new Error("ingestion must not run during construction");},
  providerDependencies:dependencies
 });
 assert.deepEqual(adapters.map(adapter=>adapter.provider+":"+adapter.model),[
  "replicate:owner/video-model","google-veo:veo-3.1-generate-001","heygen:avatar-iv"
 ]);
});
