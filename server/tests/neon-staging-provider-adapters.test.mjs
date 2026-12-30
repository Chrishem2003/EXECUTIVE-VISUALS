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
    RUNWAY_VIDEO_ROUTER_MAX_CREDITS_PER_GENERATION: "200",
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
    RUNWAY_VIDEO_ROUTER_MAX_CREDITS_PER_GENERATION: "200",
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

test("composes Aleph 2.0 only behind dedicated remote, API-project usage billing and output-host gates",()=>{
 const runwayEnv={...env,RUNWAY_ALEPH2_ENABLED:"true",RUNWAY_ALEPH2_ALLOW_REMOTE:"true",
  RUNWAY_API_USAGE_ENABLED:"true",RUNWAY_API_KEY:"runway-test-key",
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
 assert.equal(result.readiness.billing,"runway-api-tagged-task-usage");
 assert.deepEqual(result.readiness.providers,[{provider:"runway",model:"aleph2",billing:"runway-api-tagged-task-usage"}]);
 assert.equal(networkCalls,0);
});

test("Aleph 2.0 provider registration rejects missing billing or explicit output-host gates",()=>{
 const base={...env,RUNWAY_ALEPH2_ENABLED:"true",RUNWAY_API_KEY:"runway-test-key",
  RUNWAY_ALEPH2_OUTPUT_HOSTS:"*.runwayml.com",RUNWAY_API_USAGE_ENABLED:"true"};
 delete base.FAL_VIDEO_MODEL;delete base.FAL_KEY;delete base.FAL_BILLING_KEY;
 const storage=createNeonObjectStorage({endpoint:env.NEON_STORAGE_ENDPOINT,region:env.NEON_STORAGE_REGION,
  accessKeyId:env.NEON_STORAGE_ACCESS_KEY_ID,secretAccessKey:env.NEON_STORAGE_SECRET_ACCESS_KEY,
  bucket:env.NEON_STORAGE_BUCKET,fetchImpl:async()=>{throw new Error("not called");}});
 assert.throws(()=>createNeonStagingProviderAdapters({env:{...base,RUNWAY_ALEPH2_ALLOW_REMOTE:"false"},storage}),
  /explicit remote gate/);
 assert.throws(()=>createNeonStagingProviderAdapters({env:{...base,RUNWAY_ALEPH2_ALLOW_REMOTE:"true",RUNWAY_API_USAGE_ENABLED:"false"},storage}),
  /API-project tagged usage reconciliation/);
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


test("Aleph 2.0 registry supplies a distinct fail-closed owner/project submission authorizer",async()=>{
 const ownerId="123e4567-e89b-42d3-a456-426614174000";
 const projectId="223e4567-e89b-42d3-a456-426614174000";
 const runwayEnv={...env,NEON_VIDEO_TRANSFORMATION_WORKER_ENABLED:"true",
  RUNWAY_ALEPH2_ENABLED:"true",RUNWAY_ALEPH2_ALLOW_REMOTE:"true",
  RUNWAY_API_USAGE_ENABLED:"true",RUNWAY_API_KEY:"runway-test-key",
  VIDEO_GATEWAY_ENABLED:"true",VIDEO_GATEWAY_ALLOW_REMOTE:"true",
  RUNWAY_ALEPH2_OUTPUT_HOSTS:"*.runwayml.com"};
 delete runwayEnv.FAL_VIDEO_MODEL;delete runwayEnv.FAL_KEY;delete runwayEnv.FAL_BILLING_KEY;
 let authorizationReads=0;
 const authorizationContexts=[];
 const authorizeAsset=async context=>{
  authorizationReads++;
  authorizationContexts.push(context);
  return context.ownerId===ownerId&&context.projectId===projectId&&context.action==="write";
 };
 const fetchImpl=async()=>{throw new Error("provider registry test must not make network calls");};
 const storage=createNeonObjectStorage({endpoint:env.NEON_STORAGE_ENDPOINT,region:env.NEON_STORAGE_REGION,
  accessKeyId:env.NEON_STORAGE_ACCESS_KEY_ID,secretAccessKey:env.NEON_STORAGE_SECRET_ACCESS_KEY,
  bucket:env.NEON_STORAGE_BUCKET,fetchImpl});
 const result=createNeonStagingProviderAdapters({env:runwayEnv,fetchImpl,storage,authorizeAsset});
 assert.equal(typeof result.authorizeJob,"function");
 assert.equal(typeof result.authorizeSubmit,"function");
 assert.notEqual(result.authorizeJob,result.authorizeSubmit);
 assert.ok(result.readiness.providers.some(item=>item.provider==="runway"&&item.model==="aleph2"),
  "Aleph 2.0 transformation adapter must be composed when all provider gates are enabled");
 assert.equal(result.readiness.transformationSubmissionAuthorization,"enabled",
  "all six explicit Aleph submission gates must be captured as enabled at registry construction");
 assert.equal(await result.authorizeJob({ownerId,projectId}),true,
  "injected trusted owner/project authorizer must be wired into job authorization");
 assert.equal(authorizationReads,1);
 authorizationReads=0;
 authorizationContexts.length=0;
 const authorized=await result.authorizeSubmit({ownerId,projectId,adapterId:"runway:aleph2",operation:"submit"});
 assert.equal(authorizationReads,1,"valid Aleph submission must reach the trusted owner/project authorizer; "+JSON.stringify({gates:Object.fromEntries(["NEON_VIDEO_TRANSFORMATION_WORKER_ENABLED","RUNWAY_ALEPH2_ENABLED","RUNWAY_ALEPH2_ALLOW_REMOTE","RUNWAY_API_USAGE_ENABLED","VIDEO_GATEWAY_ENABLED","VIDEO_GATEWAY_ALLOW_REMOTE"].map(key=>[key,runwayEnv[key]])),ownerId,projectId,adapterId:"runway:aleph2",operation:"submit"}));
 assert.equal(authorized,true,"valid Aleph submission with all spend gates enabled must be authorized");
 assert.deepEqual(authorizationContexts,[{ownerId,projectId,action:"write"}]);
 assert.equal(await result.authorizeSubmit({ownerId,projectId,adapterId:"runway:model-router",operation:"submit"}),false);
 assert.equal(await result.authorizeSubmit({ownerId,projectId,adapterId:"runway:aleph2",operation:"poll"}),false);
 assert.equal(await result.authorizeSubmit({ownerId:"not-a-uuid",projectId,adapterId:"runway:aleph2",operation:"submit"}),false);
 assert.equal(authorizationReads,1,"invalid submission contexts must not reach the authorization service");
 runwayEnv.RUNWAY_ALEPH2_ALLOW_REMOTE="false";
 assert.equal(await result.authorizeSubmit({ownerId,projectId,adapterId:"runway:aleph2",operation:"submit"}),false);
 assert.equal(authorizationReads,1,"disabled spend gates must deny before authorization lookup");
});


test("Runway campaign provider asset facade resolves the live Neon registry lazily and fails closed before readiness", async()=>{
 const {createLazyNeonCampaignProviderAssetRepository}=await import("../neon-campaign-provider-asset-repository.mjs");
 const ownerId="11111111-1111-4111-8111-111111111111";
 const projectId="22222222-2222-4222-8222-222222222222";
 const assetId="33333333-3333-4333-8333-333333333333";
 const sha256="a".repeat(64);
 const workflow={id:assetId,ownerId,projectId,state:"ready",objectPath:ownerId+"/"+projectId+"/"+assetId+"/source.mp4",
  mediaType:"video/mp4",byteSize:1024,sha256};
 const provider={id:assetId,ownerId,projectId,objectPath:workflow.objectPath,mediaType:workflow.mediaType,
  size:workflow.byteSize,sha256,storageBucket:"executive-visuals-media"};
 let liveRepository=null;
 const calls=[];
 const providerAssets={
  async get(args){calls.push(["get",args]);return provider;},
  async createSignedUrl(args){calls.push(["sign",args]);return{url:"https://private.example/signed",asset:provider};}
 };
 const facade=createLazyNeonCampaignProviderAssetRepository({getWorkflowAssets:()=>liveRepository,providerAssets});
 assert.equal(facade.campaignRegistryBacked,true);
 await assert.rejects(()=>facade.get({ownerId,projectId,assetId}),{code:"CAMPAIGN_PROVIDER_ASSET_BRIDGE_NOT_READY"});
 assert.equal(calls.length,0,"provider metadata must not be read until the live workflow registry exists");
 liveRepository={async get(args){calls.push(["workflow",args]);return workflow;}};
 assert.deepEqual(await facade.get({ownerId,projectId,assetId}),provider);
 const signed=await facade.createSignedUrl({ownerId,projectId,assetId,expiresIn:300});
 assert.equal(signed.url,"https://private.example/signed");
 assert.deepEqual(calls.map(call=>call[0]),["workflow","get","workflow","get","workflow","get","workflow","get","sign"]);
 assert.ok(calls.every((call,index)=>call[0]==="workflow"||call[1].ownerId===ownerId&&call[1].projectId===projectId&&call[1].assetId===assetId));
});

test("Runway campaign provider asset facade rejects cross-registry metadata drift before signing",async()=>{
 const {createLazyNeonCampaignProviderAssetRepository}=await import("../neon-campaign-provider-asset-repository.mjs");
 const ownerId="11111111-1111-4111-8111-111111111111";
 const projectId="22222222-2222-4222-8222-222222222222";
 const assetId="33333333-3333-4333-8333-333333333333";
 const workflow={id:assetId,ownerId,projectId,state:"ready",objectPath:ownerId+"/"+projectId+"/"+assetId+"/source.mp4",
  mediaType:"video/mp4",byteSize:1024,sha256:"a".repeat(64)};
 let signingCalls=0;
 const facade=createLazyNeonCampaignProviderAssetRepository({getWorkflowAssets:()=>({get:async()=>workflow}),
  providerAssets:{get:async()=>({id:assetId,ownerId,projectId,objectPath:workflow.objectPath,mediaType:"video/mp4",
   size:1024,sha256:"b".repeat(64),storageBucket:"executive-visuals-media"}),
   createSignedUrl:async()=>{signingCalls++;return{asset:{},url:"https://private.example/signed"};}}});
 await assert.rejects(()=>facade.createSignedUrl({ownerId,projectId,assetId}),{code:"CAMPAIGN_PROVIDER_ASSET_REGISTRY_MISMATCH"});
 assert.equal(signingCalls,0,"mismatched private metadata must never receive a signed read URL");
});
