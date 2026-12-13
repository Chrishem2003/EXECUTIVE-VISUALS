import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { runNeonStorageBranchIsolation, validateNeonStorageRecoveryTarget } from "../../scripts/verify-neon-storage-branch-isolation.mjs";

const env = Object.freeze({
  NEON_STORAGE_RECOVERY_ENABLED: "true",
  NEON_STORAGE_RECOVERY_CONFIRMATION: "RUN_DISPOSABLE_STAGING_BRANCH_ISOLATION",
  NEON_STORAGE_PROJECT_ID: "hidden-boat-85273783",
  NEON_STORAGE_PARENT_BRANCH_ID: "br-rapid-cherry-bemy096c",
  NEON_STORAGE_REGION: "us-east-2",
  NEON_STORAGE_BUCKET: "executive-visuals-media",
  NEON_STORAGE_ENDPOINT: "https://br-rapid-cherry-bemy096c.storage.c-9.us-east-2.aws.neon.tech",
  NEON_STORAGE_ACCESS_KEY_ID: "nak_live_1234567890abcdef",
  NEON_STORAGE_SECRET_ACCESS_KEY: "nsk_live_1234567890abcdef",
  NEON_API_KEY: "test-neon-api-key-value-123456"
});

function response(status, body = {}) {
  return { ok: status >= 200 && status < 300, status, async json() { return body; } };
}

function harness({ sharedObjectMaps = false, postFailureAfterCreate = false, deleteFailure = false, parentUploadFailure = false } = {}) {
  const parentId = env.NEON_STORAGE_PARENT_BRANCH_ID;
  const projectId = env.NEON_STORAGE_PROJECT_ID;
  const parentObjects = new Map();
  const branches = new Map([[parentId, {
    id: parentId, project_id: projectId, name: "staging", parent_id: null, default: true, current_state: "ready"
  }]]);
  const objectMaps = new Map([[parentId, parentObjects]]);
  const calls = [];
  let childId = "br-disposable-branch-1234";

  const fetchImpl = async (url, options = {}) => {
    const parsed = new URL(url);
    const prefix = "/api/v2/projects/" + projectId + "/branches";
    const method = options.method || "GET";
    calls.push({ method, path: parsed.pathname });
    if (parsed.pathname === prefix && method === "POST") {
      const body = JSON.parse(options.body);
      const child = {
        id: childId, project_id: projectId, name: body.branch.name,
        parent_id: body.branch.parent_id, default: false, current_state: "ready"
      };
      branches.set(childId, child);
      objectMaps.set(childId, sharedObjectMaps ? parentObjects : new Map(parentObjects));
      return postFailureAfterCreate ? response(500) : response(201, { branch: child });
    }
    if (parsed.pathname === prefix && method === "GET") {
      return response(200, { branches: [...branches.values()] });
    }
    const detailPrefix = prefix + "/";
    const detailId = parsed.pathname.startsWith(detailPrefix) ? decodeURIComponent(parsed.pathname.slice(detailPrefix.length)) : "";
    if (detailId && !detailId.includes("/") && method === "GET") {
      const branch = branches.get(detailId);
      return branch ? response(200, { branch }) : response(404);
    }
    if (detailId && !detailId.includes("/") && method === "DELETE") {
      if (deleteFailure) return response(503);
      branches.delete(detailId);
      objectMaps.delete(detailId);
      return response(200, { branch: { id: detailId } });
    }
    return response(404);
  };

  const createStorage = ({ endpoint, bucket }) => {
    const branch = new URL(endpoint).hostname.split(".")[0];
    const objects = objectMaps.get(branch);
    if (!objects) throw new Error("Unexpected storage endpoint branch.");
    return {
      endpoint,
      bucket,
      async checkReadiness() { return { ready: true, storage: "private", bucket }; },
      async upload(path, bytes, contentType) {
        if (branch === parentId && parentUploadFailure) {
          objects.set(path, { bytes: Buffer.from(bytes), contentType });
          throw Object.assign(new Error("connection lost after storage commit"), { code: "NETWORK_RESET" });
        }
        objects.set(path, { bytes: Buffer.from(bytes), contentType });
        return { path, size: bytes.byteLength, contentType };
      },
      async verifyObject(path, expected) {
        const object = objects.get(path);
        if (!object) throw Object.assign(new Error("not found"), { code: "NEON_STORAGE_HTTP_404" });
        const sha256 = createHash("sha256").update(object.bytes).digest("hex");
        if (object.bytes.length !== expected.expectedSize) throw Object.assign(new Error("size mismatch"), { code: "NEON_OBJECT_SIZE_MISMATCH" });
        if (sha256 !== expected.expectedSha256) throw Object.assign(new Error("checksum mismatch"), { code: "NEON_OBJECT_SHA256_MISMATCH" });
        if (object.contentType !== expected.contentType) throw Object.assign(new Error("type mismatch"), { code: "NEON_OBJECT_MEDIA_TYPE_MISMATCH" });
        return { size: object.bytes.length, sha256, contentType: object.contentType };
      },
      async remove(path) { objects.delete(path); return true; }
    };
  };

  return { fetchImpl, createStorage, branches, objectMaps, parentObjects, calls, childId };
}

test("accepts only the exact isolated staging project, parent, endpoint and private bucket identity", () => {
  const identity = validateNeonStorageRecoveryTarget(env);
  assert.deepEqual(identity, {
    projectId: env.NEON_STORAGE_PROJECT_ID,
    parentBranchId: env.NEON_STORAGE_PARENT_BRANCH_ID,
    region: env.NEON_STORAGE_REGION,
    bucket: env.NEON_STORAGE_BUCKET,
    endpointHost: new URL(env.NEON_STORAGE_ENDPOINT).hostname
  });
  assert.equal(JSON.stringify(identity).includes(env.NEON_API_KEY), false);
  for (const patch of [
    { NEON_STORAGE_RECOVERY_ENABLED: "false" },
    { NEON_STORAGE_RECOVERY_CONFIRMATION: "" },
    { NEON_STORAGE_PROJECT_ID: "production-project" },
    { NEON_STORAGE_PARENT_BRANCH_ID: "br-production-branch" },
    { NEON_STORAGE_REGION: "us-east-1" },
    { NEON_STORAGE_BUCKET: "public-assets" },
    { NEON_STORAGE_ENDPOINT: "https://attacker.example.test" },
    { NEON_API_KEY: "" }
  ]) assert.throws(() => validateNeonStorageRecoveryTarget({ ...env, ...patch }));
});

test("creates one disposable child, proves inheritance and copy-on-write tombstone isolation, and cleans both branches", async () => {
  const f = harness();
  const result = await runNeonStorageBranchIsolation({
    env, fetchImpl: f.fetchImpl, createStorage: f.createStorage, delay: async () => {}
  });
  assert.equal(result.provider, "neon-object-storage");
  assert.equal(result.childBranchCreated, true);
  assert.equal(result.childBranchDeleted, true);
  assert.equal(result.inheritedObjectVerified, true);
  assert.equal(result.childOnlyObjectVerified, true);
  assert.equal(result.childTombstoneIsolated, true);
  assert.equal(result.parentObjectPreserved, true);
  assert.equal(result.childObjectAbsentFromParent, true);
  assert.equal(result.cleanupVerified, true);
  assert.equal(f.branches.has(f.childId), false);
  assert.equal(f.parentObjects.size, 0);
});

test("cleans a parent sentinel when its upload times out after a remote commit", async () => {
  const f = harness({ parentUploadFailure: true });
  await assert.rejects(
    runNeonStorageBranchIsolation({ env, fetchImpl: f.fetchImpl, createStorage: f.createStorage, delay: async () => {} }),
    /connection lost after storage commit/
  );
  assert.equal(f.parentObjects.size, 0);
  assert.equal(f.branches.size, 1);
});

test("discovers and deletes a uniquely named child when branch creation response is lost", async () => {
  const f = harness({ postFailureAfterCreate: true });
  await assert.rejects(
    runNeonStorageBranchIsolation({ env, fetchImpl: f.fetchImpl, createStorage: f.createStorage, delay: async () => {} }),
    /HTTP 500/
  );
  assert.equal(f.branches.size, 1);
  assert.equal(f.parentObjects.size, 0);
});

test("detects a child tombstone that incorrectly mutates the parent and still cleans up", async () => {
  const f = harness({ sharedObjectMaps: true });
  await assert.rejects(
    runNeonStorageBranchIsolation({ env, fetchImpl: f.fetchImpl, createStorage: f.createStorage, delay: async () => {} }),
    error => error?.code === "NEON_STORAGE_HTTP_404" || /not found/.test(error?.message || "")
  );
  assert.equal(f.branches.size, 1);
  assert.equal(f.parentObjects.size, 0);
});

test("does not delete a disposable branch when Neon reports a child branch", async () => {
  const f = harness();
  const originalFetch = f.fetchImpl;
  let injectChild = false;
  f.fetchImpl = async (url, options = {}) => {
    const result = await originalFetch(url, options);
    if (injectChild && (options.method || "GET") === "GET" && new URL(url).pathname.endsWith("/branches")) {
      const body = await result.json();
      body.branches.push({
        id: "br-unexpected-child-1234", project_id: env.NEON_STORAGE_PROJECT_ID,
        parent_id: f.childId, name: "unexpected-child", default: false, current_state: "ready"
      });
      return response(200, body);
    }
    if ((options.method || "GET") === "GET" && new URL(url).pathname.endsWith("/branches/" + f.childId)) injectChild = true;
    return result;
  };
  await assert.rejects(
    runNeonStorageBranchIsolation({ env, fetchImpl: f.fetchImpl, createStorage: f.createStorage, delay: async () => {} }),
    /child branches/
  );
  assert.equal(f.branches.has(f.childId), true);
  assert.equal(f.parentObjects.size, 0);
});
