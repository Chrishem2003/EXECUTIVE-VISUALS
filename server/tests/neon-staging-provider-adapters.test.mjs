import test from "node:test";
import assert from "node:assert/strict";
import { createNeonStagingProviderAdapters } from "../neon-staging-provider-adapters.mjs";
import { createNeonObjectStorage } from "../neon-object-storage.mjs";

const env = {
  NEON_STAGING_RUNTIME_ENABLED: "true",
  NEON_STAGING_BRANCH_NAME: "executive-visuals-staging",
  CLOUD_VIDEO_WORKER_ENABLED: "true",
  VIDEO_GATEWAY_ENABLED: "true",
  VIDEO_GATEWAY_ALLOW_REMOTE: "true",
  CLOUD_MEDIA_STORAGE_PROVIDER: "neon",
  SUPABASE_URL: "https://metadata.example.test",
  SUPABASE_SERVICE_ROLE_KEY: "test-server-secret",
  NEON_STORAGE_ENDPOINT: "https://br-staging.storage.c-9.us-east-2.aws.neon.tech",
  NEON_STORAGE_REGION: "us-east-2",
  NEON_STORAGE_ACCESS_KEY_ID: "neon_test_key",
  NEON_STORAGE_SECRET_ACCESS_KEY: "s".repeat(40),
  NEON_STORAGE_BUCKET: "executive-visuals-media",
  FAL_VIDEO_MODEL: "fal-ai/wan/v2.7/text-to-video",
  FAL_KEY: "fal-test-key",
  FAL_BILLING_KEY: "fal-billing-test-key"
};

test("composes an exact FAL model, private Neon storage and Supabase authorization without network calls", async () => {
  let networkCalls = 0;
  const fetchImpl = async () => {
    networkCalls += 1;
    throw new Error("network must not run during provider composition");
  };
  const storage = createNeonObjectStorage({
    endpoint: env.NEON_STORAGE_ENDPOINT, region: env.NEON_STORAGE_REGION,
    accessKeyId: env.NEON_STORAGE_ACCESS_KEY_ID,
    secretAccessKey: env.NEON_STORAGE_SECRET_ACCESS_KEY,
    bucket: env.NEON_STORAGE_BUCKET, fetchImpl
  });
  const result = createNeonStagingProviderAdapters({ env, fetchImpl, storage });
  assert.deepEqual(result.adapters.map(adapter => adapter.provider + ":" + adapter.model), [
    "fal:fal-ai/wan/v2.7/text-to-video"
  ]);
  assert.equal(result.storage, storage);
  assert.equal(result.readiness.storage, "neon-private");
  assert.equal(result.readiness.metadata, "supabase");
  assert.equal(result.readiness.billing, "fal-task-usage");
  assert.equal(await result.authorizeJob({ ownerId: "123e4567-e89b-42d3-a456-426614174000", projectId: null }), false);
  assert.equal(networkCalls, 0);
});

test("Neon provider registry refuses incomplete remote execution and storage gates", () => {
  assert.throws(() => createNeonStagingProviderAdapters({
    env: { ...env, VIDEO_GATEWAY_ALLOW_REMOTE: "false" },
    storage: createNeonObjectStorage({
      endpoint: env.NEON_STORAGE_ENDPOINT, region: env.NEON_STORAGE_REGION,
      accessKeyId: env.NEON_STORAGE_ACCESS_KEY_ID,
      secretAccessKey: env.NEON_STORAGE_SECRET_ACCESS_KEY,
      bucket: env.NEON_STORAGE_BUCKET,
      fetchImpl: async () => { throw new Error("not called"); }
    })
  }), /explicit worker, gateway and remote-execution gates/);
  assert.throws(() => createNeonStagingProviderAdapters({
    env: { ...env, CLOUD_MEDIA_STORAGE_PROVIDER: "supabase" },
    storage: {}
  }), /CLOUD_MEDIA_STORAGE_PROVIDER=neon/);
});

test("Neon provider registry requires a server-side FAL model and billing configuration", () => {
  const storage = createNeonObjectStorage({
    endpoint: env.NEON_STORAGE_ENDPOINT, region: env.NEON_STORAGE_REGION,
    accessKeyId: env.NEON_STORAGE_ACCESS_KEY_ID,
    secretAccessKey: env.NEON_STORAGE_SECRET_ACCESS_KEY,
    bucket: env.NEON_STORAGE_BUCKET,
    fetchImpl: async () => { throw new Error("not called"); }
  });
  assert.throws(() => createNeonStagingProviderAdapters({
    env: { ...env, FAL_VIDEO_MODEL: "" }, storage
  }), /FAL_VIDEO_MODEL/);
});


test("Neon worker registry refuses a noncanonical bucket even when storage is injected", () => {
  const storage = createNeonObjectStorage({
    endpoint: env.NEON_STORAGE_ENDPOINT, region: env.NEON_STORAGE_REGION,
    accessKeyId: env.NEON_STORAGE_ACCESS_KEY_ID,
    secretAccessKey: env.NEON_STORAGE_SECRET_ACCESS_KEY,
    bucket: env.NEON_STORAGE_BUCKET,
    fetchImpl: async () => { throw new Error("not called"); }
  });
  assert.throws(() => createNeonStagingProviderAdapters({
    env: { ...env, NEON_STORAGE_BUCKET: "custom-media" }, storage
  }), /canonical executive-visuals-media bucket/);
});


test("composes Runway Model Router on Neon with private source preparation and task-cost settlement", () => {
  const runwayEnv = {
    ...env,
    RUNWAY_MODEL_ROUTER_ENABLED: "true",
    RUNWAY_VIDEO_ALLOW_REMOTE: "true",
    RUNWAY_VIDEO_ROUTER_CONFIG: "executive-visuals-staging",
    RUNWAY_API_KEY: "runway-test-key",
    RUNWAY_OUTPUT_HOSTS: "*.cloudfront.net"
  };
  delete runwayEnv.FAL_VIDEO_MODEL;
  delete runwayEnv.FAL_KEY;
  delete runwayEnv.FAL_BILLING_KEY;
  let networkCalls = 0;
  const fetchImpl = async () => {
    networkCalls += 1;
    throw new Error("network must not run during provider composition");
  };
  const storage = createNeonObjectStorage({
    endpoint: env.NEON_STORAGE_ENDPOINT, region: env.NEON_STORAGE_REGION,
    accessKeyId: env.NEON_STORAGE_ACCESS_KEY_ID,
    secretAccessKey: env.NEON_STORAGE_SECRET_ACCESS_KEY,
    bucket: env.NEON_STORAGE_BUCKET, fetchImpl
  });
  const result = createNeonStagingProviderAdapters({ env: runwayEnv, fetchImpl, storage });
  assert.deepEqual(result.adapters.map(adapter => adapter.provider + ":" + adapter.model), [
    "runway:model-router"
  ]);
  assert.equal(result.readiness.provider, "runway");
  assert.equal(result.readiness.billing, "runway-model-router-task-cost");
  assert.deepEqual(result.readiness.providers, [{
    provider: "runway", model: "model-router", billing: "runway-model-router-task-cost"
  }]);
  assert.equal(networkCalls, 0);
});

test("Runway Neon registration fails closed without explicit output hosts or remote execution opt-in", () => {
  const runwayEnv = {
    ...env,
    RUNWAY_MODEL_ROUTER_ENABLED: "true",
    RUNWAY_VIDEO_ALLOW_REMOTE: "true",
    RUNWAY_VIDEO_ROUTER_CONFIG: "executive-visuals-staging",
    RUNWAY_API_KEY: "runway-test-key"
  };
  delete runwayEnv.FAL_VIDEO_MODEL;
  delete runwayEnv.FAL_KEY;
  delete runwayEnv.FAL_BILLING_KEY;
  const storage = createNeonObjectStorage({
    endpoint: env.NEON_STORAGE_ENDPOINT, region: env.NEON_STORAGE_REGION,
    accessKeyId: env.NEON_STORAGE_ACCESS_KEY_ID,
    secretAccessKey: env.NEON_STORAGE_SECRET_ACCESS_KEY,
    bucket: env.NEON_STORAGE_BUCKET,
    fetchImpl: async () => { throw new Error("not called"); }
  });
  assert.throws(() => createNeonStagingProviderAdapters({ env: runwayEnv, storage }), /RUNWAY_OUTPUT_HOSTS/);
  assert.throws(() => createNeonStagingProviderAdapters({
    env: { ...runwayEnv, RUNWAY_OUTPUT_HOSTS: "*.cloudfront.net", RUNWAY_VIDEO_ALLOW_REMOTE: "false" },
    storage
  }), /Runway Model Router requires its explicit remote gate/);
});

test("Neon provider registry refuses to start without any explicitly configured provider", () => {
  const noProviderEnv = { ...env };
  delete noProviderEnv.FAL_VIDEO_MODEL;
  delete noProviderEnv.FAL_KEY;
  delete noProviderEnv.FAL_BILLING_KEY;
  const storage = createNeonObjectStorage({
    endpoint: env.NEON_STORAGE_ENDPOINT, region: env.NEON_STORAGE_REGION,
    accessKeyId: env.NEON_STORAGE_ACCESS_KEY_ID,
    secretAccessKey: env.NEON_STORAGE_SECRET_ACCESS_KEY,
    bucket: env.NEON_STORAGE_BUCKET,
    fetchImpl: async () => { throw new Error("not called"); }
  });
  assert.throws(() => createNeonStagingProviderAdapters({ env: noProviderEnv, storage }), /at least one explicitly configured/);
});


test("connects a pinned Replicate model to the Neon private-ingestion worker with exact operation pricing", () => {
  const replicateEnv = {
    ...env,
    FAL_VIDEO_MODEL: "", FAL_KEY: "", FAL_BILLING_KEY: "",
    REPLICATE_VIDEO_ENABLED: "true",
    REPLICATE_VIDEO_ALLOW_REMOTE: "true",
    REPLICATE_API_TOKEN: "replicate-test-token",
    REPLICATE_VIDEO_MODEL: "owner/video-model",
    REPLICATE_VIDEO_VERSION: "a".repeat(64),
    REPLICATE_OUTPUT_HOSTS: "replicate.delivery",
    PROVIDER_OPERATION_RATE_CARDS_JSON: JSON.stringify([{
      provider: "replicate", model: "owner/video-model", operation: "video.generate",
      currency: "USD", sourceUrl: "https://replicate.com/pricing", version: "replicate-test-v1",
      observedAt: "2026-11-01T00:00:00Z", expiresAt: "2026-12-01T00:00:00Z",
      unit: "seconds", amountPerUnit: 0.01, marginFloor: 0.2
    }]),
    PROVIDER_COMMERCIAL_PRICING_POLICIES_JSON: JSON.stringify([{
      provider: "replicate", model: "owner/video-model", operation: "video.generate",
      targetGrossMargin: 0.55, operatingCostUsd: 0.01, paymentFeeRate: 0.03,
      paymentFeeFixedUsd: 0.1, minimumMarkup: 0.25, creditsPerUsd: 100
    }])
  };
  const storage = createNeonObjectStorage({
    endpoint: env.NEON_STORAGE_ENDPOINT, region: env.NEON_STORAGE_REGION,
    accessKeyId: env.NEON_STORAGE_ACCESS_KEY_ID,
    secretAccessKey: env.NEON_STORAGE_SECRET_ACCESS_KEY,
    bucket: env.NEON_STORAGE_BUCKET, fetchImpl: async () => { throw new Error("no network"); }
  });
  const result = createNeonStagingProviderAdapters({ env: replicateEnv, storage, fetchImpl: async () => { throw new Error("no network"); } });
  assert.deepEqual(result.adapters.map(adapter => adapter.provider + ":" + adapter.model), ["replicate:owner/video-model"]);
  assert.equal(result.readiness.providers[0].billing, "exact-operation-rate-card-and-task-usage");
  assert.equal(typeof result.adapters[0].submit, "function");
  assert.equal(typeof result.adapters[0].getStatus, "function");
  assert.equal(typeof result.adapters[0].ingestOutputs, "function");
  assert.equal(typeof result.adapters[0].resolveActualCost, "function");
});

test("Veo and HeyGen remain unregistered unless signed-output and identity-consent resolvers are supplied", () => {
  const base = {
    ...env,
    FAL_VIDEO_MODEL: "", FAL_KEY: "", FAL_BILLING_KEY: "",
    PROVIDER_OPERATION_RATE_CARDS_JSON: JSON.stringify([
      { provider: "google-veo", model: "veo-3.1-generate-001", operation: "video.generate", currency: "USD", sourceUrl: "https://cloud.google.com/vertex-ai/pricing", version: "veo-v1", observedAt: "2026-11-01T00:00:00Z", expiresAt: "2026-12-01T00:00:00Z", unit: "seconds", amountPerUnit: 0.1 },
      { provider: "heygen", model: "avatar-iv", operation: "video.generate", currency: "USD", sourceUrl: "https://www.heygen.com/pricing", version: "heygen-v1", observedAt: "2026-11-01T00:00:00Z", expiresAt: "2026-12-01T00:00:00Z", unit: "seconds", amountPerUnit: 0.1 }
    ])
  };
  const storage = createNeonObjectStorage({
    endpoint: env.NEON_STORAGE_ENDPOINT, region: env.NEON_STORAGE_REGION,
    accessKeyId: env.NEON_STORAGE_ACCESS_KEY_ID,
    secretAccessKey: env.NEON_STORAGE_SECRET_ACCESS_KEY,
    bucket: env.NEON_STORAGE_BUCKET, fetchImpl: async () => { throw new Error("no network"); }
  });
  assert.throws(() => createNeonStagingProviderAdapters({
    env: { ...base, GOOGLE_VEO_VIDEO_ENABLED: "true", GOOGLE_VEO_VIDEO_ALLOW_REMOTE: "true", GOOGLE_CLOUD_PROJECT_ID: "test-gcp-project-12345", GOOGLE_VEO_OUTPUT_GCS_URI: "gs://private-bucket/veo" },
    storage
  }), /workload-identity plus private GCS signed-output resolvers/);
  assert.throws(() => createNeonStagingProviderAdapters({
    env: { ...base, HEYGEN_VIDEO_ENABLED: "true", HEYGEN_VIDEO_ALLOW_REMOTE: "true", HEYGEN_API_KEY: "heygen-test", HEYGEN_OUTPUT_HOSTS: "heygen.com" },
    storage
  }), /project-scoped identity\/voice-consent resolver/);
});


test("Neon provider registration refuses exact rate cards without commercial margin and credit policy", () => {
  const unsafe = {
    ...env, FAL_VIDEO_MODEL: "", FAL_KEY: "", FAL_BILLING_KEY: "",
    REPLICATE_VIDEO_ENABLED: "true", REPLICATE_VIDEO_ALLOW_REMOTE: "true",
    REPLICATE_API_TOKEN: "replicate-test-token", REPLICATE_VIDEO_MODEL: "owner/video-model",
    REPLICATE_VIDEO_VERSION: "a".repeat(64), REPLICATE_OUTPUT_HOSTS: "replicate.delivery",
    PROVIDER_OPERATION_RATE_CARDS_JSON: JSON.stringify([{provider:"replicate",model:"owner/video-model",operation:"video.generate",currency:"USD",sourceUrl:"https://replicate.com/pricing",version:"v1",observedAt:"2026-11-01T00:00:00Z",expiresAt:"2026-12-01T00:00:00Z",unit:"seconds",amountPerUnit:0.01}])
  };
  const storage = createNeonObjectStorage({endpoint:env.NEON_STORAGE_ENDPOINT,region:env.NEON_STORAGE_REGION,accessKeyId:env.NEON_STORAGE_ACCESS_KEY_ID,secretAccessKey:env.NEON_STORAGE_SECRET_ACCESS_KEY,bucket:env.NEON_STORAGE_BUCKET,fetchImpl:async()=>{throw new Error("no network");}});
  assert.throws(()=>createNeonStagingProviderAdapters({env:unsafe,storage,fetchImpl:async()=>{throw new Error("no network");}}),/commercial pricing policy, target gross margin and positive customer-credit conversion/);
});


test("Google Veo composes with opt-in metadata-server workload identity and private GCS signing",()=>{
 const base={
  ...env,FAL_VIDEO_MODEL:"",FAL_KEY:"",FAL_BILLING_KEY:"",
  GOOGLE_VEO_VIDEO_ENABLED:"true",GOOGLE_VEO_VIDEO_ALLOW_REMOTE:"true",
  GOOGLE_CLOUD_WORKLOAD_IDENTITY_ENABLED:"true",GOOGLE_CLOUD_PROJECT_ID:"executive-visuals-staging",
  GOOGLE_CLOUD_LOCATION:"us-central1",GOOGLE_VEO_OUTPUT_GCS_URI:"gs://private-veo-bucket/executive-visuals/veo/",
  PROVIDER_OPERATION_RATE_CARDS_JSON:JSON.stringify([
   {provider:"google-veo",model:"veo-3.1-generate-001",operation:"video.generate",currency:"USD",
    sourceUrl:"https://cloud.google.com/vertex-ai/pricing",version:"veo-2026-12",observedAt:"2026-12-01T00:00:00Z",
    expiresAt:"2027-01-01T00:00:00Z",unit:"seconds",amountPerUnit:0.1}
  ]),
  PROVIDER_COMMERCIAL_PRICING_POLICIES_JSON:JSON.stringify([
   {provider:"google-veo",model:"veo-3.1-generate-001",operation:"video.generate",creditsPerUsd:100,targetGrossMargin:0.55}
  ])
 };
 let networkCalls=0;
 const fetchImpl=async()=>{networkCalls++;throw new Error("workload identity must not call metadata until execution");};
 const storage=createNeonObjectStorage({
  endpoint:env.NEON_STORAGE_ENDPOINT,region:env.NEON_STORAGE_REGION,
  accessKeyId:env.NEON_STORAGE_ACCESS_KEY_ID,secretAccessKey:env.NEON_STORAGE_SECRET_ACCESS_KEY,
  bucket:env.NEON_STORAGE_BUCKET,fetchImpl
 });
 const result=createNeonStagingProviderAdapters({env:base,storage,fetchImpl});
 assert.deepEqual(result.adapters.map(adapter=>adapter.provider+":"+adapter.model),["google-veo:veo-3.1-generate-001"]);
 assert.equal(result.readiness.providers[0].billing,"exact-operation-rate-card-and-task-usage");
 assert.equal(typeof result.adapters[0].submit,"function");
 assert.equal(typeof result.adapters[0].getStatus,"function");
 assert.equal(networkCalls,0);
});
