import test from "node:test";
import assert from "node:assert/strict";
import { createNeonWorkflowAssetUploadService } from "../neon-workflow-asset-upload-service.mjs";

const ownerA = "123e4567-e89b-42d3-a456-426614174000";
const ownerB = "423e4567-e89b-42d3-a456-426614174000";
const projectA = "223e4567-e89b-42d3-a456-426614174000";
const projectB = "523e4567-e89b-42d3-a456-426614174000";
const assetA = "323e4567-e89b-42d3-a456-426614174000";
const assetB = "623e4567-e89b-42d3-a456-426614174000";
const digest = "a".repeat(64);

function fixture() {
  const calls = [];
  const records = new Map([
    [assetA, { id: assetA, ownerId: ownerA, projectId: projectA,
      objectPath: ownerA + "/" + projectA + "/" + assetA + "/source.mp4",
      mediaType: "video/mp4", byteSize: 12, state: "ready" }],
    [assetB, { id: assetB, ownerId: ownerB, projectId: projectB,
      objectPath: ownerB + "/" + projectB + "/" + assetB + "/private.mp4",
      mediaType: "video/mp4", byteSize: 12, state: "ready" }]
  ]);
  const assets = {
    async reserveUpload(input) {
      calls.push(["reserve", input]);
      return { assetId: input.assetId, objectPath: input.objectPath, expiresAt: "2026-12-03T14:00:00.000Z" };
    },
    async completeUpload(input) {
      calls.push(["complete", input]);
      return { assetId: input.assetId, replayed: false };
    },
    async cancelUpload(input) {
      calls.push(["cancel", input]);
      const record = records.get(input.assetId);
      if (!record || record.ownerId !== input.ownerId || record.projectId !== input.projectId) {
        return { assetId: input.assetId, cancelled: false, objectPath: null, state: "not_found" };
      }
      return { assetId: input.assetId, cancelled: true, objectPath: record.objectPath, state: "cancelled" };
    },
    async get(input) {
      calls.push(["get", input]);
      const record = records.get(input.assetId);
      return record && record.ownerId === input.ownerId && record.projectId === input.projectId ? record : null;
    },
    async list(input) {
      calls.push(["list", input]);
      return [...records.values()].filter(row => row.ownerId === input.ownerId && row.projectId === input.projectId);
    }
  };
  const storage = {
    async createSignedUploadUrl(path) {
      calls.push(["sign-upload", path]);
      return "https://private.example.test/upload";
    },
    async createSignedUrl(path) {
      calls.push(["sign-download", path]);
      return "https://private.example.test/download";
    },
    async verifyObject() { return true; },
    async remove(path) { calls.push(["remove", path]); return true; }
  };
  const authorize = async ({ actorId, projectId }) =>
    (actorId === ownerA && projectId === projectA) ||
    (actorId === ownerB && projectId === projectB);
  const service = createNeonWorkflowAssetUploadService({
    assets, storage, authorizeProjectWrite: authorize, authorizeProjectRead: authorize,
    uuid: () => "723e4567-e89b-42d3-a456-426614174000"
  });
  return { service, calls };
}

test("a tenant can list only assets belonging to its authenticated owner and project", async () => {
  const { service, calls } = fixture();
  const result = await service.listAssets({ actorId: ownerA, projectId: projectA });
  assert.deepEqual(result.assets.map(asset => asset.id), [assetA]);
  assert.deepEqual(calls, [["list", { ownerId: ownerA, projectId: projectA, limit: 50 }]]);
});

test("a different tenant cannot obtain a private download URL for another tenant's asset", async () => {
  const { service, calls } = fixture();
  await assert.rejects(
    () => service.getDownloadUrl({ actorId: ownerB, projectId: projectB, assetId: assetA }),
    error => error.code === "WORKFLOW_ASSET_NOT_FOUND"
  );
  assert.deepEqual(calls, [["get", { assetId: assetA, ownerId: ownerB, projectId: projectB }]]);
  assert.equal(calls.some(([name]) => name === "sign-download"), false);
});

test("a tenant cannot list or mutate another tenant's project", async () => {
  const { service, calls } = fixture();
  await assert.rejects(
    () => service.listAssets({ actorId: ownerA, projectId: projectB }),
    error => error.code === "WORKFLOW_ASSET_PROJECT_FORBIDDEN"
  );
  await assert.rejects(
    () => service.beginUpload({ actorId: ownerA, projectId: projectB,
      originalName: "source.mp4", mediaType: "video/mp4", byteSize: 12 }),
    error => error.code === "WORKFLOW_ASSET_PROJECT_FORBIDDEN"
  );
  await assert.rejects(
    () => service.completeUpload({ actorId: ownerA, projectId: projectB, assetId: assetB,
      originalName: "source.mp4", mediaType: "video/mp4", byteSize: 12, sha256: digest }),
    error => error.code === "WORKFLOW_ASSET_PROJECT_FORBIDDEN"
  );
  await assert.rejects(
    () => service.abortUpload({ actorId: ownerA, projectId: projectB, assetId: assetB }),
    error => error.code === "WORKFLOW_ASSET_PROJECT_FORBIDDEN"
  );
  assert.deepEqual(calls, []);
});

test("download capabilities are signed only for the exact tenant-owned object path", async () => {
  const { service, calls } = fixture();
  const result = await service.getDownloadUrl({ actorId: ownerA, projectId: projectA, assetId: assetA });
  assert.equal(result.downloadUrl, "https://private.example.test/download");
  assert.deepEqual(calls, [
    ["get", { assetId: assetA, ownerId: ownerA, projectId: projectA }],
    ["sign-download", ownerA + "/" + projectA + "/" + assetA + "/source.mp4"]
  ]);
});

test("a forged actor identity cannot reserve an upload or create a signed upload capability", async () => {
  const { service, calls } = fixture();
  await assert.rejects(
    () => service.beginUpload({ actorId: ownerA, projectId: projectB,
      originalName: "forged.mp4", mediaType: "video/mp4", byteSize: 12 }),
    error => error.code === "WORKFLOW_ASSET_PROJECT_FORBIDDEN"
  );
  assert.deepEqual(calls, []);
});
