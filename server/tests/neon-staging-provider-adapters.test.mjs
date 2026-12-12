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
  assert.equal(await result.authorizeJob({ ownerId: "123e4567-e89b-42d3-a456-426614174000", projectId: "123e4567-e89b-42d3-a456-426614174001", adapterId: "runway:aleph2", operation: "execute" }), false);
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

test("composes Aleph 2.0 only behind dedicated remote, workspace-billing and output-host gates",()=>{
 const runwayEnv={...env,RUNWAY_ALEPH2_ENABLED:"true",RUNWAY_ALEPH2_ALLOW_REMOTE:"true",
  RUNWAY_WORKSPACE_USAGE_ENABLED:"true",RUNWAY_API_KEY:"runway-test-key",
  RUNWAY_ALEPH2_OUTPUT_HOSTS:"*.runwayml.com"};
 delete runwayEnv.FAL_VIDEO_MODEL;delete runwayEnv.FAL_KEY;delete runwayEnv.FAL_BILLING_KEY;
 let networkCalls=0;
 const fetchImpl=async()=>{networkCalls++;throw new Error("network must not run during provider composition");};
 const storage=createNeonObjectStorage({endpoint:env.NEON_STORAGE_ENDPOINT,region:env.NEON_STORAGE_REGION,
  accessKeyId:env.NEON_STORAGE_ACCESS_KEY_ID,secretAccessKey:env.NEON_STORAGE_SECRET_ACCESS_KEY,
  bucket:env.NEON_STORAGE_BUCKET,fetchImpl});
 const result=createNeonStagingProviderAdapters({env:runwayEnv,fetchImpl,storage});
 assert.equal(result.adapters.length,0);
 assert.equal(result.transformation.runwayAdapter.provider,"runway");
 assert.equal(result.transformation.runwayAdapter.model,"aleph2");
 assert.equal(result.readiness.billing,"runway-linked-workspace-task-usage");
 assert.deepEqual(result.readiness.providers,[{provider:"runway",model:"aleph2",billing:"runway-linked-workspace-task-usage"}]);
 assert.equal(networkCalls,0);
});

test("Aleph 2.0 provider registration rejects missing billing or explicit output-host gates",()=>{
 const base={...env,RUNWAY_ALEPH2_ENABLED:"true",RUNWAY_API_KEY:"runway-test-key",
  RUNWAY_ALEPH2_OUTPUT_HOSTS:"*.runwayml.com",RUNWAY_WORKSPACE_USAGE_ENABLED:"true"};
 delete base.FAL_VIDEO_MODEL;delete base.FAL_KEY;delete base.FAL_BILLING_KEY;
 const storage=createNeonObjectStorage({endpoint:env.NEON_STORAGE_ENDPOINT,region:env.NEON_STORAGE_REGION,
  accessKeyId:env.NEON_STORAGE_ACCESS_KEY_ID,secretAccessKey:env.NEON_STORAGE_SECRET_ACCESS_KEY,
  bucket:env.NEON_STORAGE_BUCKET,fetchImpl:async()=>{throw new Error("not called");}});
 assert.throws(()=>createNeonStagingProviderAdapters({env:{...base,RUNWAY_ALEPH2_ALLOW_REMOTE:"false"},storage}),
  /explicit remote gate/);
 assert.throws(()=>createNeonStagingProviderAdapters({env:{...base,RUNWAY_ALEPH2_ALLOW_REMOTE:"true",RUNWAY_WORKSPACE_USAGE_ENABLED:"false"},storage}),
  /linked-workspace usage billing/);
 assert.throws(()=>createNeonStagingProviderAdapters({env:{...base,RUNWAY_ALEPH2_ALLOW_REMOTE:"true",RUNWAY_ALEPH2_OUTPUT_HOSTS:""},storage}),
  /RUNWAY_ALEPH2_OUTPUT_HOSTS/);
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


test("Aleph 2.0 provider authorization requires the exact adapter and an allowlisted operation",async()=>{
 const ownerId="123e4567-e89b-42d3-a456-426614174000";
 const projectId="123e4567-e89b-42d3-a456-426614174001";
 let authorizationLookups=0;
 const fetchImpl=async url=>{
  authorizationLookups++;
  assert.match(String(url),/\/rest\/v1\/projects\?/);
  return{ok:true,json:async()=>[{id:projectId}]};
 };
 const runwayEnv={...env,RUNWAY_ALEPH2_ENABLED:"true",RUNWAY_ALEPH2_ALLOW_REMOTE:"true",
  RUNWAY_WORKSPACE_USAGE_ENABLED:"true",RUNWAY_API_KEY:"runway-test-key",
  RUNWAY_ALEPH2_OUTPUT_HOSTS:"*.runwayml.com"};
 delete runwayEnv.FAL_VIDEO_MODEL;delete runwayEnv.FAL_KEY;delete runwayEnv.FAL_BILLING_KEY;
 const storage=createNeonObjectStorage({endpoint:env.NEON_STORAGE_ENDPOINT,region:env.NEON_STORAGE_REGION,
  accessKeyId:env.NEON_STORAGE_ACCESS_KEY_ID,secretAccessKey:env.NEON_STORAGE_SECRET_ACCESS_KEY,
  bucket:env.NEON_STORAGE_BUCKET,fetchImpl});
 const result=createNeonStagingProviderAdapters({env:runwayEnv,fetchImpl,storage});
 const context={ownerId,projectId,adapterId:"runway:aleph2",operation:"execute"};
 assert.equal(await result.authorizeJob({...context,adapterId:"runway:model-router"}),false);
 assert.equal(await result.authorizeJob({...context,operation:"delete_customer"}),false);
 assert.equal(authorizationLookups,0,"invalid adapter and operation must fail before authorization lookup");
 for(const operation of ["execute","submit","poll","download","prepare_private_input","publish_private_output",
  "visual_qa","reconcile_actual_cost","settle_customer_credits"]){
  assert.equal(await result.authorizeJob({...context,operation}),true,"expected allowlisted operation: "+operation);
 }
 assert.equal(await result.authorizeSubmit({...context,operation:"poll"}),false);
 assert.equal(await result.authorizeSubmit({...context,adapterId:"runway:model-router",operation:"submit"}),false);
 assert.equal(await result.authorizeSubmit({...context,operation:"submit"}),true);
 assert.equal(authorizationLookups,10,"only valid Aleph 2.0 operations should reach project authorization");
});
