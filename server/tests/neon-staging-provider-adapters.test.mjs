import test from "node:test";
import assert from "node:assert/strict";
import { createNeonStagingProviderAdapters, isNeonStagingRunwayWorkflowAdapterConfigured } from "../neon-staging-provider-adapters.mjs";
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

test("workflow-only provider composition does not require the legacy queue worker gate", () => {
  const workflowEnv = {
    ...env,
    CLOUD_VIDEO_WORKER_ENABLED: "false",
    FAL_VIDEO_MODEL: "fal-ai/wan/v2.7/text-to-video",
    FAL_KEY: "fal-test-key",
    FAL_BILLING_KEY: "fal-billing-test-key"
  };
  const result = createNeonStagingProviderAdapters({
    env: workflowEnv, workflowOnly: true,
    fetchImpl: async () => { throw new Error("provider composition must not perform network I/O"); },
    storage: createNeonObjectStorage({
      endpoint: env.NEON_STORAGE_ENDPOINT, region: env.NEON_STORAGE_REGION,
      accessKeyId: env.NEON_STORAGE_ACCESS_KEY_ID,
      secretAccessKey: env.NEON_STORAGE_SECRET_ACCESS_KEY,
      bucket: env.NEON_STORAGE_BUCKET,
      fetchImpl: async () => { throw new Error("storage construction must not perform network I/O"); }
    })
  });
  assert.deepEqual(result.adapters.map(adapter => adapter.provider + ":" + adapter.model), [
    "fal:fal-ai/wan/v2.7/text-to-video"
  ]);
});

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
    RUNWAY_VIDEO_ROUTER_MAX_CREDITS_PER_GENERATION: "100",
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
    RUNWAY_VIDEO_ROUTER_MAX_CREDITS_PER_GENERATION: "100",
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


test("publishes Runway workflow readiness through a credential-free configuration probe",()=>{
 const runwayEnv={...env,FAL_VIDEO_MODEL:"",FAL_KEY:"",FAL_BILLING_KEY:"",
  RUNWAY_MODEL_ROUTER_ENABLED:"true",RUNWAY_VIDEO_ALLOW_REMOTE:"true",
  RUNWAY_VIDEO_ROUTER_CONFIG:"approved-router",RUNWAY_VIDEO_ROUTER_MAX_CREDITS_PER_GENERATION:"100",RUNWAY_API_KEY:"runway-test-key",
  RUNWAY_OUTPUT_HOSTS:"cdn.runway.example,*.runway.example"};
 assert.equal(isNeonStagingRunwayWorkflowAdapterConfigured({env:runwayEnv}),true);
 assert.equal(isNeonStagingRunwayWorkflowAdapterConfigured({env:{...runwayEnv,VIDEO_GATEWAY_ALLOW_REMOTE:"false"}}),false);
 assert.equal(isNeonStagingRunwayWorkflowAdapterConfigured({env:{...runwayEnv,NEON_STORAGE_BUCKET:"wrong-bucket"}}),false);
 assert.equal(isNeonStagingRunwayWorkflowAdapterConfigured({env:{...runwayEnv,NEON_STORAGE_BUCKET:undefined}}),false);
 assert.equal(isNeonStagingRunwayWorkflowAdapterConfigured({env:{...runwayEnv,RUNWAY_VIDEO_ROUTER_MAX_CREDITS_PER_GENERATION:"0"}}),false);
 assert.equal(isNeonStagingRunwayWorkflowAdapterConfigured({env:{...runwayEnv,RUNWAY_VIDEO_ROUTER_MAX_CREDITS_PER_GENERATION:undefined}}),false);
});


test("composes Google Veo and HeyGen only with exact pricing, private output hosts and identity callbacks",()=>{
 const providerEnv={...env,
  FAL_VIDEO_MODEL:"",FAL_KEY:"",FAL_BILLING_KEY:"",
  GOOGLE_VEO_VIDEO_ENABLED:"true",GOOGLE_VEO_VIDEO_ALLOW_REMOTE:"true",
  GOOGLE_CLOUD_PROJECT_ID:"ev-staging-project",GOOGLE_CLOUD_LOCATION:"us-central1",
  GOOGLE_VEO_MODEL:"veo-3.1-generate-001",GOOGLE_VEO_OUTPUT_GCS_URI:"gs://ev-private-bucket/veo/staging/",
  GOOGLE_VEO_OUTPUT_HOSTS:"storage.googleapis.com",
  HEYGEN_VIDEO_ENABLED:"true",HEYGEN_VIDEO_ALLOW_REMOTE:"true",HEYGEN_API_KEY:"heygen-test-key",
  HEYGEN_VIDEO_MODELS:"avatar-iv,avatar-v",HEYGEN_OUTPUT_HOSTS:"cdn.heygen.com",
 };
 let networkCalls=0;
 const fetchImpl=async()=>{networkCalls++;throw new Error("composition must not make network requests");};
 const storage=createNeonObjectStorage({endpoint:env.NEON_STORAGE_ENDPOINT,region:env.NEON_STORAGE_REGION,
  accessKeyId:env.NEON_STORAGE_ACCESS_KEY_ID,secretAccessKey:env.NEON_STORAGE_SECRET_ACCESS_KEY,
  bucket:env.NEON_STORAGE_BUCKET,fetchImpl});
 const result=createNeonStagingProviderAdapters({env:providerEnv,fetchImpl,storage,
  getGoogleAccessToken:async()=>"injected-short-lived-token",
  resolveGcsOutputUrl:async({uri})=>"https://storage.googleapis.com/"+uri.slice(5)+"?signed=1",
  authorizeAvatar:async()=>({authorized:true,consentVerified:true})});
 assert.deepEqual(result.adapters.map(adapter=>adapter.provider+":"+adapter.model),[
  "google-veo:veo-3.1-generate-001","heygen:avatar-iv","heygen:avatar-v"
 ]);
 assert.deepEqual(result.readiness.providers.map(x=>x.billing),[
  "google-veo-verified-rate-card-and-task-usage",
  "heygen-verified-rate-card-and-task-usage","heygen-verified-rate-card-and-task-usage"
 ]);
 assert.equal(networkCalls,0);
});

test("Veo and HeyGen provider registration fail closed when workload identity or consent is missing",()=>{
 const storage=createNeonObjectStorage({endpoint:env.NEON_STORAGE_ENDPOINT,region:env.NEON_STORAGE_REGION,
  accessKeyId:env.NEON_STORAGE_ACCESS_KEY_ID,secretAccessKey:env.NEON_STORAGE_SECRET_ACCESS_KEY,
  bucket:env.NEON_STORAGE_BUCKET,fetchImpl:async()=>{throw new Error("not called");}});
 const base={...env,FAL_VIDEO_MODEL:"",FAL_KEY:"",FAL_BILLING_KEY:""};
 const veo={...base,GOOGLE_VEO_VIDEO_ENABLED:"true",GOOGLE_VEO_VIDEO_ALLOW_REMOTE:"true",
  GOOGLE_CLOUD_PROJECT_ID:"ev-staging-project",GOOGLE_VEO_OUTPUT_GCS_URI:"gs://ev-private-bucket/veo/staging/"};
 assert.throws(()=>createNeonStagingProviderAdapters({env:veo,storage}),/workload identity and private GCS/);
 const heygen={...base,HEYGEN_VIDEO_ENABLED:"true",HEYGEN_VIDEO_ALLOW_REMOTE:"true",
  HEYGEN_API_KEY:"test-key",HEYGEN_OUTPUT_HOSTS:"cdn.heygen.com"};
 assert.throws(()=>createNeonStagingProviderAdapters({env:heygen,storage}),/project-scoped likeness\/voice-consent authorizer/);
});


test("composes Replicate only with its pinned model/version, remote gate and private output host allowlist",()=>{
 const replicateEnv={...env,FAL_VIDEO_MODEL:"",FAL_KEY:"",FAL_BILLING_KEY:"",
  REPLICATE_VIDEO_ENABLED:"true",REPLICATE_VIDEO_ALLOW_REMOTE:"true",REPLICATE_API_TOKEN:"replicate-test-token",
  REPLICATE_VIDEO_MODEL:"owner/video-model",REPLICATE_VIDEO_VERSION:"a".repeat(64),REPLICATE_OUTPUT_HOSTS:"replicate.delivery"};
 const fetchImpl=async()=>{throw new Error("provider composition must not make network calls");};
 const storage=createNeonObjectStorage({endpoint:env.NEON_STORAGE_ENDPOINT,region:env.NEON_STORAGE_REGION,
  accessKeyId:env.NEON_STORAGE_ACCESS_KEY_ID,secretAccessKey:env.NEON_STORAGE_SECRET_ACCESS_KEY,
  bucket:env.NEON_STORAGE_BUCKET,fetchImpl});
 const result=createNeonStagingProviderAdapters({env:replicateEnv,fetchImpl,storage});
 assert.deepEqual(result.adapters.map(adapter=>adapter.provider+":"+adapter.model),["replicate:owner/video-model"]);
 assert.equal(result.readiness.providers[0].billing,"replicate-verified-rate-card-and-task-runtime");
 assert.equal(result.readiness.billing,"replicate-verified-rate-card-and-task-runtime");
 assert.throws(()=>createNeonStagingProviderAdapters({env:{...replicateEnv,REPLICATE_VIDEO_ALLOW_REMOTE:"false"},fetchImpl,storage}),/explicit remote-execution gate/);
});
