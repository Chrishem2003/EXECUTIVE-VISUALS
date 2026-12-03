import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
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

test("FAL resolves a private Neon image asset into its configured image input without public asset URLs", async () => {
  const ownerId = "123e4567-e89b-42d3-a456-426614174000";
  const projectId = "223e4567-e89b-42d3-a456-426614174000";
  const assetId = "323e4567-e89b-42d3-a456-426614174000";
  const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const objectPath = ownerId + "/" + projectId + "/" + assetId + "/original.png";
  const signedUrl = env.NEON_STORAGE_ENDPOINT + "/" + env.NEON_STORAGE_BUCKET + "/" + objectPath;
  let storageReads = 0;
  const storage = {
    bucket: env.NEON_STORAGE_BUCKET,
    async upload() { throw new Error("upload must not run during source preparation"); },
    async remove() { throw new Error("delete must not run during source preparation"); },
    async createSignedUrl(path) {
      assert.equal(path, objectPath);
      return signedUrl;
    }
  };
  const workflowAssets = {
    async get({ ownerId: requestedOwner, projectId: requestedProject, assetId: requestedAsset }) {
      assert.equal(requestedOwner, ownerId);
      assert.equal(requestedProject, projectId);
      assert.equal(requestedAsset, assetId);
      return {
        id: assetId, ownerId, projectId, originalName: "approved-frame.png",
        mediaType: "image/png", byteSize: bytes.length, sha256,
        objectPath, state: "ready"
      };
    }
  };
  const fetchImpl = async url => {
    storageReads += 1;
    assert.equal(String(url), signedUrl);
    return new Response(bytes, {
      status: 200,
      headers: { "content-type": "image/png", "content-length": String(bytes.length) }
    });
  };
  const imageEnv = { ...env, FAL_VIDEO_MODEL: "fal-ai/wan-25-preview/image-to-video", FAL_VIDEO_IMAGE_INPUT_FIELD: "image_url" };
  const result = createNeonStagingProviderAdapters({
    env: imageEnv,
    fetchImpl, storage, workflowAssets
  });
  const prepared = await result.adapters[0].prepareInput({
    provider: "fal", model: imageEnv.FAL_VIDEO_MODEL, projectId,
    operation: "image-to-video", prompt: "Animate the approved product frame",
    referenceAssetIds: [assetId]
  }, { job: { owner_id: ownerId, project_id: projectId } });
  assert.match(prepared.referenceImageDataUrl, /^data:image\/png;base64,/);
  assert.equal(prepared.referenceImageDataUrl, "data:image/png;base64," + bytes.toString("base64"));
  assert.equal(storageReads, 1);
});

test("FAL Neon source preparation rejects cross-project workflow assets", async () => {
  const ownerId = "123e4567-e89b-42d3-a456-426614174000";
  const projectId = "223e4567-e89b-42d3-a456-426614174000";
  const assetId = "323e4567-e89b-42d3-a456-426614174000";
  const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const objectPath = ownerId + "/" + projectId + "/" + assetId + "/original.png";
  const storage = {
    bucket: env.NEON_STORAGE_BUCKET,
    async upload() {}, async remove() {},
    async createSignedUrl(path) {
      return env.NEON_STORAGE_ENDPOINT + "/" + env.NEON_STORAGE_BUCKET + "/" + path;
    }
  };
  const workflowAssets = {
    async get() {
      return {
        id: assetId, ownerId, projectId: "another-project", originalName: "foreign.png",
        mediaType: "image/png", byteSize: bytes.length, sha256,
        objectPath, state: "ready"
      };
    }
  };
  const imageEnv = { ...env, FAL_VIDEO_MODEL: "fal-ai/wan-25-preview/image-to-video", FAL_VIDEO_IMAGE_INPUT_FIELD: "image_url" };
  const result = createNeonStagingProviderAdapters({
    env: imageEnv,
    fetchImpl: async () => { throw new Error("foreign asset must fail before storage fetch"); },
    storage, workflowAssets
  });
  await assert.rejects(
    () => result.adapters[0].prepareInput({
      provider: "fal", model: imageEnv.FAL_VIDEO_MODEL, projectId,
      operation: "image-to-video", referenceAssetIds: [assetId]
    }, { job: { owner_id: ownerId, project_id: projectId } }),
    error => error.code === "VIDEO_INPUT_ASSET_RESOLUTION_FAILED"
  );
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
  let workflowAssetReads = 0;
  const workflowAssets = { async get() { workflowAssetReads++; throw new Error("workflow asset lookup must wait until worker execution"); } };
  const result = createNeonStagingProviderAdapters({ env: runwayEnv, fetchImpl, storage, workflowAssets });
  assert.deepEqual(result.adapters.map(adapter => adapter.provider + ":" + adapter.model), [
    "runway:model-router"
  ]);
  assert.equal(typeof result.adapters[0].prepareInput, "function");
  assert.equal(workflowAssetReads, 0);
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
