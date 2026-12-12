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
    async verifyObject(path, { expectedSize, expectedSha256, contentType }) { return { bucket: env.NEON_STORAGE_BUCKET, path, size: expectedSize, sha256: expectedSha256, contentType }; },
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
    async verifyObject(path, { expectedSize, expectedSha256, contentType }) { return { bucket: env.NEON_STORAGE_BUCKET, path, size: expectedSize, sha256: expectedSha256, contentType }; },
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

test("composes Luma Ray 3.2 with Neon private-input resolution and settled-credit billing", async () => {
  const ownerId = "123e4567-e89b-42d3-a456-426614174000";
  const projectId = "223e4567-e89b-42d3-a456-426614174000";
  const assetId = "323e4567-e89b-42d3-a456-426614174000";
  const taskId = "423e4567-e89b-42d3-a456-426614174000";
  const lumaEnv = {
    ...env,
    LUMA_VIDEO_ENABLED: "true",
    LUMA_VIDEO_ALLOW_REMOTE: "true",
    LUMA_AGENTS_API_KEY: "luma-test-key",
    LUMA_USD_PER_CREDIT: "0.003",
    LUMA_OUTPUT_HOSTS: "cdn.lumalabs.ai"
  };
  delete lumaEnv.FAL_VIDEO_MODEL;
  delete lumaEnv.FAL_KEY;
  delete lumaEnv.FAL_BILLING_KEY;
  const calls = [];
  const lumaClient = {
    minimumPollIntervalMs: 7000,
    async prepareInput(input) {
      calls.push(["prepare", input.user_id]);
      return { prompt: input.prompt, model: "ray-3.2", start_frame: input.startFrame };
    },
    async submit(payload) {
      calls.push(["submit", payload.model]);
      return { taskId, status: "queued" };
    },
    async getStatus(id) {
      calls.push(["status", id]);
      return { taskId: id, providerGenerationId: id, status: "succeeded", usage: { credits_charged: 100 } };
    }
  };
  const lumaFileService = {
    async resolveInput(input, context) {
      calls.push(["resolve", context.job.owner_id, context.job.project_id]);
      return { ...input, startFrame: { file_id: "423e4567-e89b-42d3-a456-426614174000" } };
    }
  };
  const storage = createNeonObjectStorage({
    endpoint: env.NEON_STORAGE_ENDPOINT, region: env.NEON_STORAGE_REGION,
    accessKeyId: env.NEON_STORAGE_ACCESS_KEY_ID,
    secretAccessKey: env.NEON_STORAGE_SECRET_ACCESS_KEY,
    bucket: env.NEON_STORAGE_BUCKET,
    fetchImpl: async () => { throw new Error("provider composition must not perform storage I/O"); }
  });
  const result = createNeonStagingProviderAdapters({
    env: lumaEnv,
    fetchImpl: async () => { throw new Error("provider composition must not perform network I/O"); },
    storage,
    providerDependencies: { lumaClient, lumaFileService }
  });
  const adapter = result.adapters[0];
  assert.equal(adapter.provider, "luma");
  assert.equal(adapter.model, "ray-3.2");
  assert.equal(adapter.minimumPollIntervalMs, 7000);
  assert.equal(result.readiness.billing, "luma-settled-credits-at-configured-usd-rate");
  const prepared = await adapter.prepareInput({
    provider: "luma", model: "ray-3.2", prompt: "Animate the approved frame",
    startFrameAssetId: assetId, rightsConfirmed: true
  }, { job: { owner_id: ownerId, project_id: projectId } });
  assert.deepEqual(prepared.payload.start_frame, { file_id: "423e4567-e89b-42d3-a456-426614174000" });
  const submitted = await adapter.submit(prepared);
  assert.deepEqual(submitted, { taskId, status: "queued" });
  const task = await adapter.getStatus(taskId);
  const cost = await adapter.resolveActualCost({ providerTaskId: taskId, task, model: "ray-3.2" });
  assert.equal(cost.amount, 0.3);
  assert.equal(cost.currency, "USD");
  assert.match(cost.evidenceReference, /^luma-generation-usage:/);
  assert.deepEqual(calls, [
    ["resolve", ownerId, projectId], ["prepare", ownerId], ["submit", "ray-3.2"], ["status", taskId]
  ]);
});

test("Luma staging refuses Supabase-backed provider-file metadata when no Neon repository is supplied", () => {
  const lumaEnv = {
    ...env,
    LUMA_VIDEO_ENABLED: "true",
    LUMA_VIDEO_ALLOW_REMOTE: "true",
    LUMA_AGENTS_API_KEY: "luma-test-key",
    LUMA_USD_PER_CREDIT: "0.003",
    LUMA_OUTPUT_HOSTS: "cdn.lumalabs.ai"
  };
  delete lumaEnv.FAL_VIDEO_MODEL;
  delete lumaEnv.FAL_KEY;
  delete lumaEnv.FAL_BILLING_KEY;
  assert.throws(
    () => createNeonStagingProviderAdapters({ env: lumaEnv }),
    /worker-pool-backed Neon provider-file repository/
  );
});

test("Luma Neon registration requires its explicit output-host allowlist", () => {
  const lumaEnv = {
    ...env,
    LUMA_VIDEO_ENABLED: "true",
    LUMA_VIDEO_ALLOW_REMOTE: "true",
    LUMA_AGENTS_API_KEY: "luma-test-key",
    LUMA_USD_PER_CREDIT: "0.003",
    LUMA_OUTPUT_HOSTS: ""
  };
  delete lumaEnv.FAL_VIDEO_MODEL;
  delete lumaEnv.FAL_KEY;
  delete lumaEnv.FAL_BILLING_KEY;
  const storage = createNeonObjectStorage({
    endpoint: env.NEON_STORAGE_ENDPOINT, region: env.NEON_STORAGE_REGION,
    accessKeyId: env.NEON_STORAGE_ACCESS_KEY_ID,
    secretAccessKey: env.NEON_STORAGE_SECRET_ACCESS_KEY,
    bucket: env.NEON_STORAGE_BUCKET,
    fetchImpl: async () => { throw new Error("not called"); }
  });
  assert.throws(
    () => createNeonStagingProviderAdapters({ env: lumaEnv, storage }),
    /LUMA_OUTPUT_HOSTS/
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
