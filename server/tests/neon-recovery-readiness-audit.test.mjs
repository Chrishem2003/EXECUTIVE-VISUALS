import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  runNeonRecoveryReadinessAudit,
  validateNeonRecoveryAuditTarget
} from "../../scripts/audit-neon-recovery-readiness.mjs";

const env = Object.freeze({
  NEON_RECOVERY_AUDIT_ENABLED: "true",
  NEON_RECOVERY_AUDIT_CONFIRMATION: "RUN_READ_ONLY_NEON_RECOVERY_AUDIT",
  NEON_RECOVERY_PROJECT_ID: "hidden-boat-85273783",
  NEON_RECOVERY_BRANCH_ID: "br-rapid-cherry-bemy096c",
  NEON_RECOVERY_REGION: "aws-us-east-2",
  NEON_API_KEY: "test-neon-api-key-value-123456"
});
const now = new Date("2026-12-02T12:00:00.000Z");

function response(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, async json() { return body; } };
}

function fixture({
  retention = 21600,
  snapshots = [{
    id: "snap-icy-lab-be43t5cl",
    name: "pre-0012-0013-staging-migration-2026-11-30",
    source_branch_id: env.NEON_RECOVERY_BRANCH_ID,
    created_at: "2026-11-30T16:43:35Z",
    manual: true,
    full_size: 33275904
  }],
  schedule = [],
  branchState = "ready",
  projectId = env.NEON_RECOVERY_PROJECT_ID,
  region = env.NEON_RECOVERY_REGION
} = {}) {
  const calls = [];
  const payloads = new Map([
    ["/projects/" + projectId, { project: {
      id: projectId, name: "Executive-Visuals-Staging-Isolated",
      region_id: region, history_retention_seconds: retention
    } }],
    ["/projects/" + projectId + "/branches", { branches: [
      { id: env.NEON_RECOVERY_BRANCH_ID, name: "staging", default: true, current_state: branchState },
      { id: "br-proud-surf-beq7fu8d", name: "migration-validation-0012-0013", parent_id: env.NEON_RECOVERY_BRANCH_ID, default: false, current_state: "ready" }
    ] }],
    ["/projects/" + projectId + "/snapshots", { snapshots }],
    ["/projects/" + projectId + "/branches/" + env.NEON_RECOVERY_BRANCH_ID + "/backup_schedule", { schedule }]
  ]);
  const fetchImpl = async (url, options = {}) => {
    const path = new URL(url).pathname.replace("/api/v2", "");
    calls.push({ path, method: options.method, authorization: options.headers?.authorization });
    if (options.method !== "GET") return response({}, 405);
    const payload = payloads.get(path);
    return payload ? response(payload) : response({}, 404);
  };
  return { fetchImpl, calls };
}

test("requires exact isolated staging identity and explicit read-only confirmation", () => {
  assert.deepEqual(validateNeonRecoveryAuditTarget(env), {
    projectId: "hidden-boat-85273783",
    branchId: "br-rapid-cherry-bemy096c",
    branchName: "staging",
    region: "aws-us-east-2"
  });
  for (const patch of [
    { NEON_RECOVERY_AUDIT_ENABLED: "false" },
    { NEON_RECOVERY_AUDIT_CONFIRMATION: "" },
    { NEON_RECOVERY_PROJECT_ID: "production-project" },
    { NEON_RECOVERY_BRANCH_ID: "br-production-branch" },
    { NEON_RECOVERY_REGION: "aws-us-west-2" },
    { NEON_API_KEY: "" }
  ]) assert.throws(() => validateNeonRecoveryAuditTarget({ ...env, ...patch }));
});

test("reports the observed six-hour history window, missing schedule and stale manual snapshot without writes", async () => {
  const f = fixture();
  const report = await runNeonRecoveryReadinessAudit({ env, fetchImpl: f.fetchImpl, now: () => now });
  assert.equal(report.status, "attention_required");
  assert.equal(report.postgres.historyRetentionSeconds, 21600);
  assert.equal(report.postgres.historyRetentionHours, 6);
  assert.equal(report.postgres.sevenDayTargetMet, false);
  assert.equal(report.postgres.automaticSnapshotSchedule.length, 0);
  assert.equal(report.postgres.latestSnapshot.id, "snap-icy-lab-be43t5cl");
  assert.equal(report.postgres.latestSnapshotWithin24Hours, false);
  assert.equal(report.postgres.childBranches.length, 1);
  assert.equal(report.objectStorage.postgresInstantRestoreIncludesObjectStorage, false);
  assert.equal(report.objectStorage.offPlatformBackupStatus, "not_assessed");
  assert.ok(report.gates.some(g => g.code === "POSTGRES_HISTORY_BELOW_SEVEN_DAY_TARGET"));
  assert.ok(report.gates.some(g => g.code === "AUTOMATED_SNAPSHOT_SCHEDULE_NOT_CONFIGURED"));
  assert.ok(report.gates.some(g => g.code === "LATEST_SNAPSHOT_OLDER_THAN_24_HOURS"));
  assert.ok(f.calls.every(call => call.method === "GET"));
  assert.ok(f.calls.every(call => call.authorization === "Bearer " + env.NEON_API_KEY));
  assert.equal(JSON.stringify(report).includes(env.NEON_API_KEY), false);
});

test("recognizes seven-day retention, a configured schedule and a fresh snapshot", async () => {
  const f = fixture({
    retention: 604800,
    snapshots: [{
      id: "snap-fresh-12345678", name: "daily-staging",
      source_branch_id: env.NEON_RECOVERY_BRANCH_ID,
      created_at: "2026-12-02T11:00:00Z", manual: false, full_size: 1000
    }],
    schedule: [{ frequency: "daily", hour: 2 }]
  });
  const report = await runNeonRecoveryReadinessAudit({ env, fetchImpl: f.fetchImpl, now: () => now });
  assert.equal(report.postgres.sevenDayTargetMet, true);
  assert.equal(report.postgres.latestSnapshotWithin24Hours, true);
  assert.deepEqual(report.postgres.automaticSnapshotSchedule, [{ frequency: "daily", hour: 2, day: null }]);
  assert.equal(report.status, "attention_required");
  assert.ok(report.gates.some(g => g.code === "OBJECT_STORAGE_OFF_PLATFORM_BACKUP_NOT_ASSESSED"));
  assert.ok(report.gates.some(g => g.code === "RECOVERY_TIME_OBJECTIVE_NOT_MEASURED"));
});

test("does not treat snapshots from another branch as staging backups", async () => {
  const f = fixture({ snapshots: [{
    id: "snap-other-branch-123456", name: "other",
    source_branch_id: "br-another-branch-123456",
    created_at: "2026-12-02T11:00:00Z", manual: true
  }] });
  const report = await runNeonRecoveryReadinessAudit({ env, fetchImpl: f.fetchImpl, now: () => now });
  assert.equal(report.postgres.snapshots.length, 0);
  assert.equal(report.postgres.latestSnapshot, null);
  assert.equal(report.status, "blocked");
  assert.ok(report.gates.some(g => g.code === "NO_SNAPSHOT_FOR_STAGING_BRANCH"));
});

test("rejects a project or branch that is not the exact approved ready staging target", async () => {
  for (const options of [
    { projectId: "different-project" },
    { region: "aws-us-west-2" },
    { branchState: "suspended" }
  ]) {
    const f = fixture(options);
    await assert.rejects(runNeonRecoveryReadinessAudit({ env, fetchImpl: f.fetchImpl, now: () => now }));
  }
});

test("fails closed when Neon API is unavailable and does not retry with another target", async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, method: options.method });
    return response({}, 503);
  };
  await assert.rejects(
    runNeonRecoveryReadinessAudit({ env, fetchImpl, now: () => now }),
    /HTTP 503/
  );
  assert.equal(calls.length, 4);
  assert.ok(calls.every(call => call.method === "GET"));
});

test("rejects invalid project history retention and malformed API collections", async () => {
  const badRetention = fixture({ retention: -1 });
  await assert.rejects(runNeonRecoveryReadinessAudit({ env, fetchImpl: badRetention.fetchImpl, now: () => now }));
  const badCollection = fixture();
  const fetchImpl = async (url, options) => {
    const path = new URL(url).pathname.replace("/api/v2", "");
    if (path.endsWith("/snapshots")) return response({ snapshots: {} });
    return badCollection.fetchImpl(url, options);
  };
  await assert.rejects(runNeonRecoveryReadinessAudit({ env, fetchImpl, now: () => now }));
});


test("live recovery audit workflow is manual, read-only, exact-staging scoped and artifact-backed", async () => {
  const workflow = await readFile(new URL("../../.github/workflows/neon-staging-recovery-readiness.yml", import.meta.url), "utf8");
  const script = await readFile(new URL("../../scripts/audit-neon-recovery-readiness.mjs", import.meta.url), "utf8");
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /confirm_read_only_recovery_audit:/);
  assert.match(workflow, /type: boolean/);
  assert.match(workflow, /default: false/);
  assert.match(workflow, /inputs\.confirm_read_only_recovery_audit == true && github\.ref == 'refs\/heads\/main'/);
  assert.match(workflow, /environment:\s*\n\s+name: staging/);
  assert.match(workflow, /NEON_RECOVERY_PROJECT_ID: hidden-boat-85273783/);
  assert.match(workflow, /NEON_RECOVERY_BRANCH_ID: br-rapid-cherry-bemy096c/);
  assert.match(workflow, /NEON_RECOVERY_AUDIT_CONFIRMATION: RUN_READ_ONLY_NEON_RECOVERY_AUDIT/);
  assert.match(workflow, /NEON_API_KEY: \$\{\{ secrets\.NEON_API_KEY \}\}/);
  assert.match(workflow, /run: npm run audit:neon-recovery-readiness/);
  assert.match(workflow, /actions\/upload-artifact@v4/);
  assert.doesNotMatch(workflow, /^\s{2}(?:push|pull_request):/m);
  assert.doesNotMatch(script, /method:\s*["'](?:POST|PUT|PATCH|DELETE)["']/i);
  assert.doesNotMatch(script, /\/restore|\/reset|\/backup_schedule["']\s*,\s*["'](?:PUT|POST|PATCH|DELETE)/i);
});
