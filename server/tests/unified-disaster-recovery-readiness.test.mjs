import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildUnifiedDisasterRecoveryReadinessReport } from "../unified-disaster-recovery-readiness.mjs";
import { validateUnifiedDisasterRecoveryEnvironment } from "../../scripts/audit-executive-visuals-disaster-recovery.mjs";

const postgres = () => ({
  auditType: "read-only-neon-recovery-readiness",
  status: "ready_for_recovery_drill",
  target: {
    projectId: "hidden-boat-85273783",
    branchId: "br-rapid-cherry-bemy096c",
    branchName: "staging",
    region: "aws-us-east-2"
  },
  postgres: {
    historyRetentionSeconds: 604800,
    historyRetentionHours: 168,
    latestSnapshot: { ageSeconds: 3600 },
    latestSnapshotWithin24Hours: true,
    automaticSnapshotSchedule: [{ frequency: "daily", hour: 3, day: null }]
  },
  gates: [{ code: "OBJECT_STORAGE_OFF_PLATFORM_BACKUP_NOT_ASSESSED", severity: "warning" }]
});

const media = (status = "fresh") => ({
  auditType: "executive-visuals-media-backup-freshness",
  status,
  source: { provider: "neon-object-storage", bucket: "executive-visuals-media" },
  destination: { provider: "cloudflare-r2", bucket: "executive-visuals-backups" },
  latestBackup: { backupId: "123e4567-e89b-42d3-a456-426614174000", objectCount: 12, totalBytes: 1024 },
  rpo: { targetSeconds: 86400, ageSeconds: 3600, status: status === "stale" ? "stale" : status },
  integrity: { mode: "full-sha256-readback", checkedObjectCount: 12, missingObjectCount: 0, mismatchObjectCount: 0 },
  bucketUsage: { objectCount: 13, totalBytes: 2048, maxTotalBytes: 8000000000, withinBudget: status !== "over_budget" }
});

test("combines healthy database and media evidence without claiming launch readiness", () => {
  const report = buildUnifiedDisasterRecoveryReadinessReport({
    postgresReport: postgres(), mediaReport: media(),
    auditedAt: new Date("2026-12-02T10:00:00.000Z")
  });
  assert.equal(report.status, "attention_required");
  assert.equal(report.launchReady, false);
  assert.equal(report.database.historyRetentionSeconds, 604800);
  assert.equal(report.media.status, "fresh");
  assert.equal(report.recoveryObjectives.mediaBackupAgeSeconds, 3600);
  assert.equal(report.recoveryObjectives.recoveryTimeObjectiveStatus, "not_measured_full_restore_drill_required");
  assert.ok(report.gates.some(gate => gate.code === "RECOVERY_TIME_OBJECTIVE_NOT_MEASURED"));
  assert.ok(!report.gates.some(gate => gate.code === "OBJECT_STORAGE_OFF_PLATFORM_BACKUP_NOT_ASSESSED"));
});

test("blocks readiness when media backup is missing, corrupt or over budget", () => {
  for (const status of ["missing", "integrity_failure", "over_budget"]) {
    const report = buildUnifiedDisasterRecoveryReadinessReport({ postgresReport: postgres(), mediaReport: media(status) });
    assert.equal(report.status, "blocked");
    assert.equal(report.launchReady, false);
  }
});

test("marks stale media backup as attention required and adds a corrective action", () => {
  const report = buildUnifiedDisasterRecoveryReadinessReport({ postgresReport: postgres(), mediaReport: media("stale") });
  assert.equal(report.status, "attention_required");
  assert.ok(report.gates.some(gate => gate.code === "OFFSITE_MEDIA_BACKUP_EXCEEDS_RPO_TARGET"));
  assert.ok(report.nextActions.some(action => action.includes("new verified staging media offsite backup")));
});

test("rejects mismatched Neon staging and media storage identities", () => {
  assert.throws(() => buildUnifiedDisasterRecoveryReadinessReport({
    postgresReport: { ...postgres(), target: { ...postgres().target, branchId: "production" } },
    mediaReport: media()
  }), /approved isolated staging target/);
  assert.throws(() => buildUnifiedDisasterRecoveryReadinessReport({
    postgresReport: postgres(),
    mediaReport: { ...media(), destination: { provider: "cloudflare-r2", bucket: "production" } }
  }), /approved staging and offsite bucket identities/);
});

test("unified audit environment requires both read-only Neon and private R2 confirmations", () => {
  const env = {
    NEON_RECOVERY_AUDIT_ENABLED: "true",
    NEON_RECOVERY_AUDIT_CONFIRMATION: "RUN_READ_ONLY_NEON_RECOVERY_AUDIT",
    NEON_RECOVERY_PROJECT_ID: "hidden-boat-85273783",
    NEON_RECOVERY_BRANCH_ID: "br-rapid-cherry-bemy096c",
    NEON_RECOVERY_REGION: "aws-us-east-2",
    NEON_API_KEY: "public-test-placeholder",
    EXECUTIVE_VISUALS_RECOVERY_AUDIT_HOLD_LIFTED: "true",
    R2_ACCOUNT_ID: "73fcbb668f329e8ee333d6df4fdb078c",
    R2_ACCESS_KEY_ID: "public-test-id",
    R2_SECRET_ACCESS_KEY: "public-test-secret",
    R2_BACKUP_BUCKET: "executive-visuals-backups",
    R2_BACKUP_BUCKET_PRIVACY_CONFIRMATION: "PRIVATE_BUCKET_VERIFIED_IN_CLOUDFLARE_DASHBOARD",
    MEDIA_BACKUP_AUDIT_ENABLED: "true",
    MEDIA_BACKUP_AUDIT_CONFIRMATION: "RUN_READ_ONLY_MEDIA_BACKUP_AUDIT",
    MEDIA_BACKUP_AUDIT_VERIFY_OBJECTS: "false"
  };
  assert.equal(validateUnifiedDisasterRecoveryEnvironment(env), true);
  assert.throws(() => validateUnifiedDisasterRecoveryEnvironment({ ...env, NEON_RECOVERY_AUDIT_ENABLED: "false" }), /explicit read-only staging confirmation/);
  assert.throws(() => validateUnifiedDisasterRecoveryEnvironment({ ...env, EXECUTIVE_VISUALS_RECOVERY_AUDIT_HOLD_LIFTED: "false" }), /issue #953 recovery safety hold/);
  assert.throws(() => validateUnifiedDisasterRecoveryEnvironment({ ...env, R2_BACKUP_BUCKET_PRIVACY_CONFIRMATION: "" }), /Missing required media backup audit settings/);
});

test("unified recovery workflow is manual, staging-protected, and read-only", async () => {
  const workflow = await readFile(new URL("../../.github/workflows/unified-disaster-recovery-readiness.yml", import.meta.url), "utf8");
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /confirm_run_unified_readiness_audit:/);
  assert.match(workflow, /confirm_backup_bucket_is_private:/);
  assert.match(workflow, /confirm_recovery_cutover_hold_lifted:/);
  assert.match(workflow, /confirm_full_object_readback:/);
  assert.match(workflow, /environment:\s*\n\s+name: staging/);
  assert.match(workflow, /NEON_RECOVERY_BRANCH_ID: br-rapid-cherry-bemy096c/);
  assert.match(workflow, /R2_BACKUP_BUCKET: executive-visuals-backups/);
  assert.match(workflow, /refs\/heads\/main/);
  assert.doesNotMatch(workflow, /^\s{2}(?:push|pull_request|schedule):/m);
});
