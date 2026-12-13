import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  runNeonObjectStorageBranchRecoveryDrill,
  validateNeonObjectRecoveryEnvironment
} from "../../scripts/run-neon-object-storage-branch-recovery-drill.mjs";

const env = Object.freeze({
  NEON_OBJECT_RECOVERY_DRILL_ENABLED: "true",
  NEON_OBJECT_RECOVERY_DRILL_CONFIRMATION: "CREATE_AND_DELETE_TWO_DISPOSABLE_OBJECT_STORAGE_BRANCHES",
  NEON_PROJECT_ID: "hidden-boat-85273783",
  NEON_PARENT_BRANCH_ID: "br-rapid-cherry-bemy096c",
  NEON_STORAGE_REGION: "us-east-2",
  NEON_STORAGE_BUCKET: "executive-visuals-media",
  NEON_API_KEY: "test-neon-management-api-key-123456",
  NEON_STORAGE_ACCESS_KEY_ID: "neon_test_key_123",
  NEON_STORAGE_SECRET_ACCESS_KEY: "s".repeat(40)
});
const projectId = env.NEON_PROJECT_ID;
const parentId = env.NEON_PARENT_BRANCH_ID;
const projectPath = "/projects/" + projectId;

function json(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, async json() { return body; } };
}
function fixture(options = {}) {
  const { publicBucket = false, computeOnSeed = false, postAmbiguous = false,
    deleteChildFails = false, storageDoesNotInherit = false, storageNotReadyFirst = false, postAmbiguousListFailsOnce = false } = options;
  const branches = new Map([
    [parentId, { id: parentId, name: "staging", parent_id: null, default: true, current_state: "ready" }],
    ["br-legacy-test-000001", { id: "br-legacy-test-000001", name: "migration-validation", parent_id: parentId, default: false, current_state: "ready" }]
  ]);
  const objects = new Map([[parentId, new Map()]]);
  const calls = [];
  const branchIds = [];
  const storageReads = new Map();
  let listFailureUsed = false;
  const fetchImpl = async (url, requestOptions = {}) => {
    const parsed = new URL(url);
    const path = parsed.pathname.replace("/api/v2", "");
    const method = requestOptions.method || "GET";
    calls.push({ method, path, body: requestOptions.body ? JSON.parse(requestOptions.body) : null });
    if (requestOptions.headers?.authorization !== "Bearer " + env.NEON_API_KEY) return json({}, 401);
    if (path === projectPath && method === "GET") return json({ project: { id: projectId, region_id: "aws-us-east-2" } });
    if (path === projectPath + "/branches" && method === "GET") {
      if (postAmbiguousListFailsOnce && branchIds.length > 0 && !listFailureUsed) { listFailureUsed = true; return json({}, 503); }
      return json({ branches: [...branches.values()] });
    }
    if (path === projectPath + "/branches" && method === "POST") {
      const body = JSON.parse(requestOptions.body).branch;
      const id = body.parent_id === parentId ? "br-seed-test-000001" : "br-child-test-000001";
      const item = { id, name: body.name, parent_id: body.parent_id, default: false, current_state: "ready" };
      branches.set(id, item);
      branchIds.push(id);
      const parentObjects = objects.get(body.parent_id) || new Map();
      objects.set(id, new Map(storageDoesNotInherit && id === "br-child-test-000001" ? [] : parentObjects));
      if (postAmbiguous || postAmbiguousListFailsOnce) throw Object.assign(new Error("socket reset after POST"), { code: "ECONNRESET" });
      return json({ branch: item }, 201);
    }
    const match = path.match(/^\/projects\/[^/]+\/branches\/([^/]+)(?:\/(storage|buckets|endpoints))?$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      const sub = match[2] || "";
      if (method === "GET" && !sub) return branches.has(id) ? json({ branch: branches.get(id) }) : json({}, 404);
      if (method === "GET" && sub === "storage") {
        const count = (storageReads.get(id) || 0) + 1;
        storageReads.set(id, count);
        if (storageNotReadyFirst && id !== parentId && count === 1) return json({}, 404);
        return json({
          enabled: true,
          s3_endpoint: "https://" + id + ".storage.c-9.us-east-2.aws.neon.tech",
          region: "us-east-2",
          force_path_style: true
        });
      }
      if (method === "GET" && sub === "buckets") return json({ buckets: [{
        name: "executive-visuals-media", access_level: publicBucket ? "public_read" : "private"
      }] });
      if (method === "GET" && sub === "endpoints") return json({
        endpoints: computeOnSeed && id === "br-seed-test-000001" ? [{ id: "ep-unexpected" }] : []
      });
      if (method === "DELETE" && !sub) {
        if (deleteChildFails && id === "br-child-test-000001") return json({}, 500);
        if ([...branches.values()].some(item => item.parent_id === id)) return json({}, 409);
        branches.delete(id);
        objects.delete(id);
        return json({}, 200);
      }
    }
    return json({}, 404);
  };
  const storageFactory = ({ endpoint, bucket }) => {
    const id = new URL(endpoint).hostname.split(".")[0];
    const store = objects.get(id);
    if (!store) throw new Error("Unknown test branch storage endpoint.");
    return {
      async checkReadiness() {
        return { ready: true, storage: "private", provider: "neon-object-storage", bucket };
      },
      async upload(path, bytes, contentType) {
        store.set(path, { bytes: Buffer.from(bytes), contentType });
        return { bucket, path, size: bytes.length, contentType };
      },
      async verifyObject(path, expected) {
        const item = store.get(path);
        if (!item) throw Object.assign(new Error("object not found"), { status: 404, code: "NEON_STORAGE_HTTP_404" });
        const sha256 = createHash("sha256").update(item.bytes).digest("hex");
        if (item.bytes.length !== expected.expectedSize || sha256 !== expected.expectedSha256 || item.contentType !== expected.contentType) {
          throw Object.assign(new Error("object mismatch"), { code: "NEON_OBJECT_CHECKSUM_MISMATCH" });
        }
        return { bucket, path, size: item.bytes.length, sha256, contentType: item.contentType };
      },
      async remove(path) { store.delete(path); return true; }
    };
  };
  return { fetchImpl, storageFactory, branches, objects, calls, branchIds };
}
const run = options => runNeonObjectStorageBranchRecoveryDrill({
  env,
  now: () => new Date("2026-12-02T12:00:00.000Z"),
  sleep: async () => {},
  maxWaitMs: 100,
  pollIntervalMs: 1,
  ...options
});

test("requires explicit approval and exact staging project, parent, bucket and storage credentials", () => {
  assert.equal(validateNeonObjectRecoveryEnvironment(env), true);
  for (const patch of [
    { NEON_OBJECT_RECOVERY_DRILL_ENABLED: "false" },
    { NEON_OBJECT_RECOVERY_DRILL_CONFIRMATION: "" },
    { NEON_PROJECT_ID: "production-project" },
    { NEON_PARENT_BRANCH_ID: "br-production" },
    { NEON_STORAGE_REGION: "us-west-2" },
    { NEON_STORAGE_BUCKET: "public-assets" },
    { NEON_API_KEY: "" },
    { NEON_STORAGE_ACCESS_KEY_ID: "" },
    { NEON_STORAGE_SECRET_ACCESS_KEY: "" }
  ]) assert.throws(() => validateNeonObjectRecoveryEnvironment({ ...env, ...patch }));
});

test("creates two no-compute branches and proves inherited objects, tombstones and writes are isolated", async () => {
  const h = fixture();
  const report = await run({ fetchImpl: h.fetchImpl, storageFactory: h.storageFactory });
  assert.equal(report.status, "branchable_object_storage_recovery_passed");
  assert.equal(report.branchCountBefore, 2);
  assert.equal(report.branchCountAfterCleanup, 2);
  assert.equal(report.unexpectedComputeEndpointsDetected, false);
  assert.equal(report.inheritedBucketVerified, true);
  assert.equal(report.inheritedObjectVerified, true);
  assert.equal(report.childTombstoneIsolated, true);
  assert.equal(report.childWriteIsolated, true);
  assert.equal(report.parentObjectPreserved, true);
  assert.equal(report.parentBranchUnchanged, true);
  assert.equal(report.cleanupConfirmed, true);
  assert.equal(h.branchIds.length, 2);
  assert.equal(h.branches.size, 2);
  assert.equal(h.objects.get(parentId).size, 0);
  const createCalls = h.calls.filter(call => call.method === "POST" && call.path === projectPath + "/branches");
  assert.ok(createCalls.every(call => !("endpoints" in call.body)));
  assert.ok(createCalls.every(call => Date.parse(call.body.branch.expires_at) > Date.parse("2026-12-02T12:00:00.000Z")));
  assert.ok(createCalls.every(call => Date.parse(call.body.branch.expires_at) <= Date.parse("2026-12-02T13:00:00.000Z")));
  assert.equal(h.calls.filter(call => call.method === "DELETE" && call.path.includes("/branches/")).length, 2);
});

test("waits for branchable Object Storage registration after branch readiness", async () => {
  const h = fixture({ storageNotReadyFirst: true });
  const report = await run({ fetchImpl: h.fetchImpl, storageFactory: h.storageFactory });
  assert.equal(report.status, "branchable_object_storage_recovery_passed");
  assert.equal(report.cleanupConfirmed, true);
  assert.ok(h.calls.some(call => call.path.endsWith("/storage")));
});

test("reconciles an ambiguous branch-create response without retrying non-idempotent POST", async () => {
  const h = fixture({ postAmbiguous: true });
  const report = await run({ fetchImpl: h.fetchImpl, storageFactory: h.storageFactory });
  assert.equal(report.status, "branchable_object_storage_recovery_passed");
  assert.equal(h.calls.filter(call => call.method === "POST" && call.path === projectPath + "/branches").length, 2);
  assert.equal(report.cleanupConfirmed, true);
});


test("reconciles a branch after an ambiguous create and transient inventory failure during final cleanup", async () => {
  const h = fixture({ postAmbiguousListFailsOnce: true });
  await assert.rejects(run({ fetchImpl: h.fetchImpl, storageFactory: h.storageFactory }), error => {
    assert.equal(error.report.cleanupConfirmed, true);
    assert.equal(error.report.orphanedBranches.length, 0);
    assert.equal(error.report.cleanup.length, 1);
    return true;
  });
  assert.equal(h.branches.size, 2);
});

test("refuses public buckets before creating any disposable branch", async () => {
  const h = fixture({ publicBucket: true });
  await assert.rejects(run({ fetchImpl: h.fetchImpl, storageFactory: h.storageFactory }), error => {
    assert.equal(error.report.status, "failed");
    assert.equal(error.report.cleanupConfirmed, true);
    return true;
  });
  assert.equal(h.branchIds.length, 0);
});

test("refuses to exceed the conservative ten-branch ceiling before creation", async () => {
  const h = fixture();
  for (let index = 0; index < 8; index += 1) {
    const id = "br-extra-test-" + String(index).padStart(6, "0");
    h.branches.set(id, { id, name: "extra-" + index, parent_id: parentId, default: false, current_state: "ready" });
  }
  await assert.rejects(run({ fetchImpl: h.fetchImpl, storageFactory: h.storageFactory }), error => error.code === "NEON_OBJECT_RECOVERY_BRANCH_BUDGET_EXCEEDED");
  assert.equal(h.branchIds.length, 0);
});

test("fails closed if Neon unexpectedly creates a compute endpoint and cleans its branch", async () => {
  const h = fixture({ computeOnSeed: true });
  await assert.rejects(run({ fetchImpl: h.fetchImpl, storageFactory: h.storageFactory }), error => {
    assert.equal(error.report.unexpectedComputeEndpointsDetected, true);
    assert.equal(error.report.cleanupConfirmed, true);
    return true;
  });
  assert.equal(h.branches.size, 2);
});

test("fails if the child does not inherit its parent's object and still cleans both branches", async () => {
  const h = fixture({ storageDoesNotInherit: true });
  await assert.rejects(run({ fetchImpl: h.fetchImpl, storageFactory: h.storageFactory }), error => {
    assert.equal(error.report.inheritedObjectVerified, false);
    assert.equal(error.report.cleanupConfirmed, true);
    return true;
  });
  assert.equal(h.branches.size, 2);
});

test("reports an unconfirmed cleanup failure instead of claiming a successful drill", async () => {
  const h = fixture({ deleteChildFails: true });
  await assert.rejects(run({ fetchImpl: h.fetchImpl, storageFactory: h.storageFactory }), error => {
    assert.equal(error.report.status, "failed_cleanup_unconfirmed");
    assert.equal(error.report.cleanupConfirmed, false);
    assert.equal(error.report.orphanedBranches.length, 2);
    return true;
  });
  assert.equal(h.branches.size, 4);
});

test("workflow is manual, branch-restricted, protected and requires two-branch confirmation", async () => {
  const workflow = await readFile(new URL("../../.github/workflows/neon-staging-object-storage-recovery.yml", import.meta.url), "utf8");
  const script = await readFile(new URL("../../scripts/run-neon-object-storage-branch-recovery-drill.mjs", import.meta.url), "utf8");
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /confirm_create_and_delete_two_disposable_branches:/);
  assert.match(workflow, /type: boolean/);
  assert.match(workflow, /default: false/);
  assert.match(workflow, /environment:[\s\S]*?name: staging/);
  assert.match(workflow, /NEON_API_KEY: \$\{\{ secrets\.NEON_API_KEY \}\}/);
  assert.match(workflow, /NEON_STORAGE_ACCESS_KEY_ID: \$\{\{ secrets\.NEON_STORAGE_ACCESS_KEY_ID \}\}/);
  assert.match(workflow, /NEON_STORAGE_SECRET_ACCESS_KEY: \$\{\{ secrets\.NEON_STORAGE_SECRET_ACCESS_KEY \}\}/);
  assert.match(workflow, /npm run drill:neon-object-recovery/);
  assert.match(workflow, /actions\/upload-artifact@v4/);
  assert.doesNotMatch(workflow, /^\s{2}(?:push|pull_request):/m);
  assert.match(script, /init_source: "parent-data"/);
  assert.doesNotMatch(script, /endpoints:\s*\[/);
});
