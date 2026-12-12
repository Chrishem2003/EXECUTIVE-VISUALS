import test from "node:test";
import assert from "node:assert/strict";
import { createCloudAssetRepository } from "../cloud-assets.mjs";

const ownerA = "123e4567-e89b-42d3-a456-426614174000";
const ownerB = "223e4567-e89b-42d3-a456-426614174000";
const projectA = "323e4567-e89b-42d3-a456-426614174000";
const assetA = "423e4567-e89b-42d3-a456-426614174000";
const bytes = new Uint8Array([1, 2, 3, 4]);

function harness({ row = null, authorize = async () => false } = {}) {
  const calls = [];
  const storageCalls = [];
  const assetRow = row ?? {
    id: assetA,
    owner_id: ownerA,
    project_id: null,
    original_name: "private.png",
    media_type: "image/png",
    byte_size: bytes.byteLength,
    sha256: "a".repeat(64),
    storage_bucket: "executive-visuals-media",
    object_path: ownerA + "/" + assetA + "/original.png",
    derivative_of: null,
    metadata: {},
    created_at: "2026-11-28T00:00:00.000Z",
    deleted_at: null
  };
  const storage = {
    async upload(path) { storageCalls.push({ method: "upload", path }); return { bucket: "executive-visuals-media", path, size: bytes.byteLength }; },
    async uploadFile(path) { storageCalls.push({ method: "uploadFile", path }); return { bucket: "executive-visuals-media", path, size: bytes.byteLength, sha256: "a".repeat(64) }; },
    async remove(path) { storageCalls.push({ method: "remove", path }); return true; },
    async createSignedUrl(path) { storageCalls.push({ method: "sign", path }); return "https://storage.example.test/signed"; },
    async verifyObject(path, options = {}) { storageCalls.push({ method: "verifyObject", path }); return { bucket: "executive-visuals-media", path, size: options.expectedSize, sha256: options.expectedSha256, contentType: options.contentType }; }
  };
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, method: options.method || "GET", body: options.body });
    if ((options.method || "GET") === "PATCH") {
      return { ok: true, status: 200, async text() { return JSON.stringify([{ ...assetRow, deleted_at: "2026-11-28T00:00:00.000Z" }]); } };
    }
    return { ok: true, status: 200, async text() { return JSON.stringify([assetRow]); } };
  };
  const repo = createCloudAssetRepository({
    url: "https://example.supabase.co",
    serviceRoleKey: "staging-test-service-key",
    storage,
    authorize,
    fetchImpl
  });
  return { repo, calls, storageCalls };
}

test("personal asset lookup hides another tenant's object as not found", async () => {
  const f = harness();
  await assert.rejects(
    () => f.repo.get({ ownerId: ownerB, assetId: assetA }),
    error => error.code === "CLOUD_ASSET_NOT_FOUND"
  );
  assert.equal(f.storageCalls.length, 0);
});

test("project asset lookup denies a non-member even when its metadata row exists", async () => {
  const f = harness({
    row: { id: assetA, owner_id: ownerA, project_id: projectA,
      original_name: "team.png", media_type: "image/png", byte_size: 4,
      sha256: "a".repeat(64), storage_bucket: "executive-visuals-media",
      object_path: projectA + "/" + assetA + "/original.png", derivative_of: null,
      metadata: {}, created_at: "2026-11-28T00:00:00.000Z", deleted_at: null },
    authorize: async () => false
  });
  await assert.rejects(
    () => f.repo.get({ ownerId: ownerB, assetId: assetA }),
    error => error.code === "CLOUD_ASSET_ACCESS_DENIED"
  );
  assert.equal(f.storageCalls.length, 0);
});

test("unauthorized project members cannot obtain signed download URLs", async () => {
  const f = harness({
    row: { id: assetA, owner_id: ownerA, project_id: projectA,
      original_name: "team.png", media_type: "image/png", byte_size: 4,
      sha256: "a".repeat(64), storage_bucket: "executive-visuals-media",
      object_path: projectA + "/" + assetA + "/original.png", derivative_of: null,
      metadata: {}, created_at: "2026-11-28T00:00:00.000Z", deleted_at: null },
    authorize: async () => false
  });
  await assert.rejects(
    () => f.repo.createSignedUrl({ ownerId: ownerB, assetId: assetA }),
    error => error.code === "CLOUD_ASSET_ACCESS_DENIED"
  );
  assert.equal(f.storageCalls.some(call => call.method === "sign"), false);
});

test("unauthorized project listing is denied before querying asset metadata", async () => {
  const f = harness({ authorize: async () => false });
  await assert.rejects(
    () => f.repo.list({ ownerId: ownerB, projectId: projectA }),
    error => error.code === "CLOUD_ASSET_ACCESS_DENIED"
  );
  assert.equal(f.calls.length, 0);
  assert.equal(f.storageCalls.length, 0);
});

test("unauthorized project upload is denied before writing object bytes or metadata", async () => {
  const f = harness({ authorize: async () => false });
  await assert.rejects(
    () => f.repo.create({
      ownerId: ownerB, projectId: projectA, originalName: "attack.png",
      mediaType: "image/png", bytes
    }),
    error => error.code === "CLOUD_ASSET_ACCESS_DENIED"
  );
  assert.equal(f.calls.length, 0);
  assert.equal(f.storageCalls.length, 0);
});

test("unauthorized project deletion cannot tombstone metadata or remove the object", async () => {
  const f = harness({
    row: { id: assetA, owner_id: ownerA, project_id: projectA,
      original_name: "team.png", media_type: "image/png", byte_size: 4,
      sha256: "a".repeat(64), storage_bucket: "executive-visuals-media",
      object_path: projectA + "/" + assetA + "/original.png", derivative_of: null,
      metadata: {}, created_at: "2026-11-28T00:00:00.000Z", deleted_at: null },
    authorize: async () => false
  });
  await assert.rejects(
    () => f.repo.softDelete({ ownerId: ownerB, assetId: assetA }),
    error => error.code === "CLOUD_ASSET_ACCESS_DENIED"
  );
  assert.equal(f.calls.some(call => call.method === "PATCH"), false);
  assert.equal(f.storageCalls.some(call => call.method === "remove"), false);
});

test("permission lookup errors do not fall back to storage access", async () => {
  const f = harness({
    row: { id: assetA, owner_id: ownerA, project_id: projectA,
      original_name: "team.png", media_type: "image/png", byte_size: 4,
      sha256: "a".repeat(64), storage_bucket: "executive-visuals-media",
      object_path: projectA + "/" + assetA + "/original.png", derivative_of: null,
      metadata: {}, created_at: "2026-11-28T00:00:00.000Z", deleted_at: null },
    authorize: async () => { throw new Error("permission backend unavailable"); }
  });
  await assert.rejects(
    () => f.repo.createSignedUrl({ ownerId: ownerB, assetId: assetA }),
    /permission backend unavailable/
  );
  assert.equal(f.storageCalls.length, 0);
});
