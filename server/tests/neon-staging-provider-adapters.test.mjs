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


test("composes direct Runway Aleph 2.0 transformation dependencies with private Neon media and task-cost evidence", async () => {
  const alephEnv = {
    ...env,
    RUNWAY_ALEPH2_TRANSFORMATION_ENABLED: "true",
    RUNWAY_VIDEO_ALLOW_REMOTE: "true",
    RUNWAY_API_KEY: "runway-test-key",
    RUNWAY_OUTPUT_HOSTS: "*.cloudfront.net"
  };
  delete alephEnv.FAL_VIDEO_MODEL;
  delete alephEnv.FAL_KEY;
  delete alephEnv.FAL_BILLING_KEY;
  let networkCalls = 0;
  const fetchImpl = async () => {
    networkCalls += 1;
    throw new Error("network must not run during Aleph 2.0 composition");
  };
  const storage = createNeonObjectStorage({
    endpoint: env.NEON_STORAGE_ENDPOINT, region: env.NEON_STORAGE_REGION,
    accessKeyId: env.NEON_STORAGE_ACCESS_KEY_ID,
    secretAccessKey: env.NEON_STORAGE_SECRET_ACCESS_KEY,
    bucket: env.NEON_STORAGE_BUCKET, fetchImpl
  });
  const result = createNeonStagingProviderAdapters({ env: alephEnv, fetchImpl, storage });
  assert.deepEqual(result.adapters.map(adapter => adapter.provider + ":" + adapter.model), [
    "runway:aleph2"
  ]);
  assert.equal(result.transformationDependencies.adapters[0].id, "runway:aleph2");
  assert.equal(typeof result.transformationDependencies.authorizeJob, "function");
  assert.equal(typeof result.transformationDependencies.authorizeSubmit, "function");
  assert.notEqual(result.transformationDependencies.authorizeJob, result.transformationDependencies.authorizeSubmit);
  assert.equal(await result.transformationDependencies.authorizeSubmit({ operation: "poll", adapterId: "runway:aleph2" }), false);
  assert.equal(await result.transformationDependencies.authorizeSubmit({ operation: "submit", adapterId: "runway:other" }), false);
  assert.equal(await result.transformationDependencies.authorizeSubmit({
    operation: "submit", adapterId: "runway:aleph2",
    ownerId: "22222222-2222-4222-8222-222222222222",
    projectId: "33333333-3333-4333-8333-333333333333"
  }), false, "provider dispatch must include the durable job identity");
  assert.equal(typeof result.transformationDependencies.mediaIO.prepareInput, "function");
  assert.equal(typeof result.transformationDependencies.mediaIO.publish, "function");
  assert.equal(typeof result.transformationDependencies.mediaIO.discardUnpublished, "function");
  assert.equal(typeof result.transformationDependencies.visualQa.inspect, "function");
  assert.equal(typeof result.transformationDependencies.resolveActualCost, "function");
  assert.equal(typeof result.transformationDependencies.preflight, "function");
  assert.equal(result.readiness.transformation.model, "aleph2");
  assert.equal(result.readiness.transformation.billing, "terminal-task-cost");
  assert.equal(result.readiness.transformation.qa, "ffprobe-plus-ffmpeg-full-decode");
  assert.equal(networkCalls, 0);
});

test("Aleph 2.0 Neon registration refuses missing output host allowlist and remote opt-in", () => {
  const alephEnv = {
    ...env,
    RUNWAY_ALEPH2_TRANSFORMATION_ENABLED: "true",
    RUNWAY_VIDEO_ALLOW_REMOTE: "true",
    RUNWAY_API_KEY: "runway-test-key"
  };
  delete alephEnv.FAL_VIDEO_MODEL;
  delete alephEnv.FAL_KEY;
  delete alephEnv.FAL_BILLING_KEY;
  const storage = createNeonObjectStorage({
    endpoint: env.NEON_STORAGE_ENDPOINT, region: env.NEON_STORAGE_REGION,
    accessKeyId: env.NEON_STORAGE_ACCESS_KEY_ID,
    secretAccessKey: env.NEON_STORAGE_SECRET_ACCESS_KEY,
    bucket: env.NEON_STORAGE_BUCKET,
    fetchImpl: async () => { throw new Error("not called"); }
  });
  assert.throws(() => createNeonStagingProviderAdapters({ env: alephEnv, storage }), /RUNWAY_OUTPUT_HOSTS/);
  assert.throws(() => createNeonStagingProviderAdapters({
    env: { ...alephEnv, RUNWAY_OUTPUT_HOSTS: "*.cloudfront.net", RUNWAY_VIDEO_ALLOW_REMOTE: "false" }, storage
  }), /explicit remote gate/);
});


test("Aleph 2.0 startup uses the worker-scoped FFPROBE_PATH and FFMPEG_PATH", async () => {
  const commands = [];
  const configuredEnv = {
    ...env,
    RUNWAY_ALEPH2_TRANSFORMATION_ENABLED: "true",
    RUNWAY_VIDEO_ALLOW_REMOTE: "true",
    RUNWAY_API_KEY: "runway-test-key",
    RUNWAY_OUTPUT_HOSTS: "storage.example.test",
    FFPROBE_PATH: "/worker-tools/ffprobe",
    FFMPEG_PATH: "/worker-tools/ffmpeg"
  };
  const fetchImpl = async () => { throw new Error("network must not run during media readiness"); };
  const storage = createNeonObjectStorage({
    endpoint: env.NEON_STORAGE_ENDPOINT, region: env.NEON_STORAGE_REGION,
    accessKeyId: env.NEON_STORAGE_ACCESS_KEY_ID,
    secretAccessKey: env.NEON_STORAGE_SECRET_ACCESS_KEY,
    bucket: env.NEON_STORAGE_BUCKET, fetchImpl
  });
  const registry = createNeonStagingProviderAdapters({
    env: configuredEnv,
    fetchImpl,
    storage,
    execFileImpl: (command, args, options, callback) => {
      commands.push({ command, args, options });
      callback(null, command + " version test-build\n", "");
    }
  });
  const readiness = await registry.transformationDependencies.checkReadiness();
  assert.equal(readiness.ready, true);
  assert.deepEqual(commands.map(call => call.command).sort(), [
    "/worker-tools/ffmpeg",
    "/worker-tools/ffprobe"
  ]);
  assert.ok(commands.every(call => call.args[0] === "-version" && call.options.timeout <= 10000));
});
