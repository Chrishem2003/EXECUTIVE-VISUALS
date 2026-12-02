import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  APPROVED_NEON_PITR_TARGET,
  runNeonPitrBranchRehearsal,
  validateNeonPitrRehearsalConfig
} from "../../scripts/run-neon-pitr-branch-rehearsal.mjs";

const fixedNow = new Date("2026-12-02T12:00:00.000Z");
const env = Object.freeze({
  NEON_PITR_REHEARSAL_ENABLED: "true",
  NEON_PITR_REHEARSAL_CONFIRMATION: "CREATE_AND_DELETE_ONE_DISPOSABLE_STAGING_BRANCH",
  NEON_PITR_PROJECT_ID: "hidden-boat-85273783",
  NEON_PITR_PARENT_BRANCH_ID: "br-rapid-cherry-bemy096c",
  NEON_PITR_REGION: "aws-us-east-2",
  NEON_PITR_REHEARSAL_TIMESTAMP: "2026-12-02T11:00:00Z",
  NEON_API_KEY: "test-neon-api-key-value-123456"
});
const base = "https://console.neon.tech/api/v2";
const projectPath = "/projects/" + env.NEON_PITR_PROJECT_ID;
const parentPath = projectPath + "/branches/" + env.NEON_PITR_PARENT_BRANCH_ID;
const branchId = "br-pitr-drill-test-12345678";

function response(body = {}, status = 200) {
  return { ok: status >= 200 && status < 300, status, async json() { return body; } };
}
function harness({ retention = 21600, parentReady = true, cleanupFails = false, postAmbiguous = false, deleteDelayPolls = 0, deleteAmbiguous = false } = {}) {
  const calls = [];
  let created = null;
  let deleted = false;
  let deleteRequested = false;
  let deletePolls = 0;
  const fetchImpl = async (url, options = {}) => {
    const path = new URL(url).pathname.replace("/api/v2", "");
    const method = options.method || "GET";
    calls.push({ path, method, body: options.body ? JSON.parse(options.body) : null });
    if (options.headers?.authorization !== "Bearer " + env.NEON_API_KEY) return response({}, 401);
    if (path === projectPath && method === "GET") return response({ project: {
      id: env.NEON_PITR_PROJECT_ID, region_id: env.NEON_PITR_REGION, history_retention_seconds: retention
    } });
    if (path === parentPath && method === "GET") return response({ branch: {
      id: env.NEON_PITR_PARENT_BRANCH_ID, name: "staging", default: true,
      current_state: parentReady ? "ready" : "suspended"
    } });
    if (path === projectPath + "/branches" && method === "POST") {
      const body = JSON.parse(options.body);
      created = { id: branchId, name: body.branch.name, parent_id: body.branch.parent_id,
        current_state: "init", parent_lsn: "0/ABC123" };
      if (postAmbiguous) throw Object.assign(new Error("socket reset after POST"), { code: "ECONNRESET" });
      return response({ branch: created }, 201);
    }
    if (path === projectPath + "/branches" && method === "GET") {
      if (deleteRequested && !deleted) {
        deletePolls += 1;
        if (deletePolls > deleteDelayPolls) deleted = true;
      }
      return response({ branches: deleted || !created ? [] : [created] });
    }
    if (path === projectPath + "/branches/" + branchId && method === "GET") {
      if (deleted || !created) return response({}, 404);
      return response({ branch: { ...created, current_state: "ready" } });
    }
    if (path === projectPath + "/branches/" + branchId && method === "DELETE") {
      if (cleanupFails) return response({}, 500);
      deleteRequested = true;
      if (deleteDelayPolls === 0) deleted = true;
      if (deleteAmbiguous) throw Object.assign(new Error("socket reset after DELETE"), { code: "ECONNRESET" });
      return response({}, 200);
    }
    return response({}, 404);
  };
  return { fetchImpl, calls, get created() { return created; }, get deleted() { return deleted; } };
}

test("requires explicit create-and-delete confirmation, exact isolated staging identity and UTC timestamp", () => {
  assert.deepEqual(validateNeonPitrRehearsalConfig(env, fixedNow), {
    ...APPROVED_NEON_PITR_TARGET, timestamp: "2026-12-02T11:00:00.000Z"
  });
  for (const patch of [
    { NEON_PITR_REHEARSAL_ENABLED: "false" },
    { NEON_PITR_REHEARSAL_CONFIRMATION: "" },
    { NEON_PITR_PROJECT_ID: "production-project" },
    { NEON_PITR_PARENT_BRANCH_ID: "br-production" },
    { NEON_PITR_REGION: "aws-us-west-2" },
    { NEON_PITR_REHEARSAL_TIMESTAMP: "yesterday" },
    { NEON_PITR_REHEARSAL_TIMESTAMP: "2026-12-02T12:00:00Z" },
    { NEON_API_KEY: "" }
  ]) assert.throws(() => validateNeonPitrRehearsalConfig({ ...env, ...patch }, fixedNow));
});

test("creates a compute-free historical child, waits for ready and confirms exact cleanup", async () => {
  const h = harness();
  let clock = fixedNow.getTime();
  const report = await runNeonPitrBranchRehearsal({
    env, fetchImpl: h.fetchImpl, now: () => new Date(clock += 1000), sleep: async () => {},
    maxWaitMs: 100, pollIntervalMs: 1
  });
  const post = h.calls.find(call => call.method === "POST");
  assert.ok(post);
  assert.equal(post.body.branch.parent_id, env.NEON_PITR_PARENT_BRANCH_ID);
  assert.equal(post.body.branch.parent_timestamp, "2026-12-02T11:00:00.000Z");
  assert.equal(post.body.branch.init_source, "parent-data");
  assert.equal("endpoints" in post.body, false);
  assert.equal(report.status, "pitr_branch_rehearsal_passed");
  assert.equal(report.branchCreated, true);
  assert.equal(report.branchReachedReady, true);
  assert.equal(report.branchDeleted, true);
  assert.equal(report.cleanupConfirmed, true);
  assert.equal(report.observedParentLsn, "0/ABC123");
  assert.equal(report.databaseLogicalChecksums, "not_run_no_compute_endpoint");
  assert.equal(report.objectStorageRecovery, "not_part_of_postgres_pitr");
  assert.ok(report.recoveryTimeSeconds >= 0);
  assert.equal(h.deleted, true);
  assert.ok(h.calls.every(call => call.method === "GET" || call.method === "POST" || call.method === "DELETE"));
});

test("rejects an expired history point or non-ready parent before branch creation", async () => {
  const expired = harness({ retention: 1800 });
  await assert.rejects(runNeonPitrBranchRehearsal({
    env, fetchImpl: expired.fetchImpl, now: () => fixedNow, sleep: async () => {}
  }), error => error.code === "NEON_PITR_HISTORY_OUT_OF_RANGE");
  assert.equal(expired.calls.some(call => call.method === "POST"), false);

  const suspended = harness({ parentReady: false });
  await assert.rejects(runNeonPitrBranchRehearsal({
    env, fetchImpl: suspended.fetchImpl, now: () => fixedNow, sleep: async () => {}
  }), error => error.code === "NEON_PITR_PARENT_NOT_READY");
  assert.equal(suspended.calls.some(call => call.method === "POST"), false);
});

test("reconciles an ambiguous non-idempotent create response without retrying POST", async () => {
  const h = harness({ postAmbiguous: true });
  let clock = fixedNow.getTime();
  const report = await runNeonPitrBranchRehearsal({
    env, fetchImpl: h.fetchImpl, now: () => new Date(clock += 1000), sleep: async () => {},
    maxWaitMs: 100, pollIntervalMs: 1
  });
  assert.equal(h.calls.filter(call => call.method === "POST").length, 1);
  assert.equal(report.branchCreated, true);
  assert.equal(report.branchDeleted, true);
  assert.equal(report.status, "pitr_branch_rehearsal_passed");
});


test("waits for Neon asynchronous branch deletion to finish before passing", async () => {
  const h = harness({ deleteDelayPolls: 2 });
  let clock = fixedNow.getTime();
  const report = await runNeonPitrBranchRehearsal({
    env, fetchImpl: h.fetchImpl, now: () => new Date(clock += 1000), sleep: async () => {},
    maxWaitMs: 100, pollIntervalMs: 1
  });
  assert.equal(report.status, "pitr_branch_rehearsal_passed");
  assert.equal(report.branchDeleted, true);
  assert.equal(h.deleted, true);
  assert.ok(h.calls.filter(call => call.path === projectPath + "/branches" && call.method === "GET").length >= 3);
});

test("does not delete a branch when its name or parent identity cannot be proven", async () => {
  const h = harness();
  const wrappedFetch = async (url, options) => {
    const result = await h.fetchImpl(url, options);
    if (options.method === "GET" && new URL(url).pathname.endsWith("/" + branchId) && result.ok) {
      return response({ branch: { id: branchId, name: "unexpected-name", parent_id: env.NEON_PITR_PARENT_BRANCH_ID } });
    }
    return result;
  };
  await assert.rejects(runNeonPitrBranchRehearsal({
    env, fetchImpl: wrappedFetch, now: () => fixedNow, sleep: async () => {}, maxWaitMs: 10, pollIntervalMs: 1
  }));
  assert.equal(h.calls.some(call => call.method === "DELETE"), false);
});


test("reconciles an ambiguous delete response by observing absence without retrying DELETE", async () => {
  const h = harness({ deleteAmbiguous: true });
  let clock = fixedNow.getTime();
  const report = await runNeonPitrBranchRehearsal({
    env, fetchImpl: h.fetchImpl, now: () => new Date(clock += 1000), sleep: async () => {},
    maxWaitMs: 100, pollIntervalMs: 1
  });
  assert.equal(report.status, "pitr_branch_rehearsal_passed");
  assert.equal(report.branchDeleted, true);
  assert.equal(h.calls.filter(call => call.method === "DELETE").length, 1);
});

test("reports cleanup failure and never claims a passed rehearsal", async () => {
  const h = harness({ cleanupFails: true });
  let clock = fixedNow.getTime();
  await assert.rejects(runNeonPitrBranchRehearsal({
    env, fetchImpl: h.fetchImpl, now: () => new Date(clock += 1000), sleep: async () => {},
    maxWaitMs: 100, pollIntervalMs: 1
  }), error => {
    assert.equal(error.report.status, "failed_cleanup_unconfirmed");
    assert.equal(error.report.branchReachedReady, true);
    assert.equal(error.report.branchDeleted, false);
    return true;
  });
});

test("workflow is manual, protected, exact-staging scoped and does not create compute", async () => {
  const workflow = await readFile(new URL("../../.github/workflows/neon-staging-pitr-rehearsal.yml", import.meta.url), "utf8");
  const script = await readFile(new URL("../../scripts/run-neon-pitr-branch-rehearsal.mjs", import.meta.url), "utf8");
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /confirm_create_and_delete_disposable_branch:/);
  assert.match(workflow, /type: boolean/);
  assert.match(workflow, /default: false/);
  assert.match(workflow, /environment:\s*\n\s+name: staging/);
  assert.match(workflow, /NEON_PITR_PROJECT_ID: hidden-boat-85273783/);
  assert.match(workflow, /NEON_PITR_PARENT_BRANCH_ID: br-rapid-cherry-bemy096c/);
  assert.match(workflow, /NEON_API_KEY: \$\{\{ secrets\.NEON_API_KEY \}\}/);
  assert.match(workflow, /npm run rehearsal:neon-pitr/);
  assert.match(workflow, /actions\/upload-artifact@v4/);
  assert.doesNotMatch(workflow, /^\s{2}(?:push|pull_request):/m);
  assert.doesNotMatch(script, /"endpoints"\s*:/);
});
