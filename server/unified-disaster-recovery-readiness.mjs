const APPROVED_TARGET = Object.freeze({
  projectId: "hidden-boat-85273783",
  branchId: "br-rapid-cherry-bemy096c",
  branchName: "staging",
  region: "aws-us-east-2"
});

const MEDIA_STATUSES = new Set(["fresh", "stale", "integrity_failure", "over_budget", "missing"]);

export function buildUnifiedDisasterRecoveryReadinessReport({
  postgresReport,
  mediaReport,
  auditedAt = new Date()
} = {}) {
  if (!postgresReport || postgresReport.auditType !== "read-only-neon-recovery-readiness" ||
      !postgresReport.target || !postgresReport.postgres || !Array.isArray(postgresReport.gates) ||
      postgresReport.gates.some(gate => !gate || typeof gate.code !== "string" || !["critical", "warning", "info"].includes(gate.severity)) ||
      !Number.isSafeInteger(postgresReport.postgres.historyRetentionSeconds) || postgresReport.postgres.historyRetentionSeconds < 0) {
    throw new Error("Unified disaster recovery audit requires a valid Neon PostgreSQL readiness report.");
  }
  if (!mediaReport || mediaReport.auditType !== "executive-visuals-media-backup-freshness" ||
      !MEDIA_STATUSES.has(mediaReport.status) || !mediaReport.rpo || !mediaReport.integrity ||
      !mediaReport.bucketUsage) {
    throw new Error("Unified disaster recovery audit requires a valid media backup audit report.");
  }
  if (!(auditedAt instanceof Date) || !Number.isFinite(auditedAt.getTime())) {
    throw new Error("Unified disaster recovery audit timestamp is invalid.");
  }
  if (postgresReport.target.projectId !== APPROVED_TARGET.projectId ||
      postgresReport.target.branchId !== APPROVED_TARGET.branchId ||
      postgresReport.target.branchName !== APPROVED_TARGET.branchName ||
      postgresReport.target.region !== APPROVED_TARGET.region) {
    throw new Error("Neon readiness report does not match the approved isolated staging target.");
  }
  if (mediaReport.source?.provider !== "neon-object-storage" ||
      mediaReport.source?.bucket !== "executive-visuals-media" ||
      mediaReport.destination?.provider !== "cloudflare-r2" ||
      mediaReport.destination?.bucket !== "executive-visuals-backups") {
    throw new Error("Media backup report does not match the approved staging and offsite bucket identities.");
  }

  const gates = postgresReport.gates
    .filter(gate => gate?.code !== "OBJECT_STORAGE_OFF_PLATFORM_BACKUP_NOT_ASSESSED")
    .map(gate => ({ code: gate.code, severity: gate.severity }));
  if (postgresReport.status === "blocked" && !gates.some(gate => gate.severity === "critical")) {
    gates.push({ code: "POSTGRES_RECOVERY_READINESS_BLOCKED", severity: "critical" });
  }
  if (mediaReport.status === "missing") {
    gates.push({ code: "OFFSITE_MEDIA_BACKUP_NOT_FOUND", severity: "critical" });
  } else if (mediaReport.status === "integrity_failure") {
    gates.push({ code: "OFFSITE_MEDIA_BACKUP_INTEGRITY_FAILURE", severity: "critical" });
  } else if (mediaReport.status === "over_budget") {
    gates.push({ code: "OFFSITE_MEDIA_BACKUP_STORAGE_BUDGET_EXCEEDED", severity: "critical" });
  } else if (mediaReport.status === "stale") {
    gates.push({ code: "OFFSITE_MEDIA_BACKUP_EXCEEDS_RPO_TARGET", severity: "warning" });
  }
  gates.push({ code: "RECOVERY_TIME_OBJECTIVE_NOT_MEASURED", severity: "warning" });

  const hasCritical = gates.some(gate => gate.severity === "critical");
  const hasWarning = gates.some(gate => gate.severity === "warning");
  const status = hasCritical ? "blocked" : hasWarning ? "attention_required" : "ready_for_recovery_drill";
  const nextActions = [];
  if (postgresReport.status === "blocked") nextActions.push("Resolve critical PostgreSQL recovery readiness gates.");
  if (postgresReport.postgres.historyRetentionSeconds < 7 * 24 * 60 * 60) {
    nextActions.push("Review PostgreSQL history retention against the seven-day recovery target.");
  }
  if (mediaReport.status === "missing") nextActions.push("Create the approved private R2 backup bucket, configure staging credentials, and perform the first verified media backup.");
  if (mediaReport.status === "stale") nextActions.push("Run a new verified staging media offsite backup.");
  if (mediaReport.status === "integrity_failure") nextActions.push("Repair or replace missing/corrupted media backup objects before relying on the offsite recovery point.");
  if (mediaReport.status === "over_budget") nextActions.push("Review retained backup inventory and run the separately approved retention plan.");
  if (mediaReport.integrity.mode !== "full-sha256-readback") {
    nextActions.push("Perform an explicitly approved full SHA-256 read-back audit of the latest media backup.");
  }
  nextActions.push("Perform a complete isolated database-and-media restore drill and measure end-to-end RTO.");
  return Object.freeze({
    schemaVersion: 1,
    auditType: "executive-visuals-unified-disaster-recovery-readiness",
    auditedAt: auditedAt.toISOString(),
    target: {
      projectId: APPROVED_TARGET.projectId,
      branchId: APPROVED_TARGET.branchId,
      branchName: APPROVED_TARGET.branchName,
      region: APPROVED_TARGET.region
    },
    status,
    launchReady: false,
    launchReadiness: "not_launch_ready_until_full_restore_drill_and_RTO_validation",
    database: {
      status: postgresReport.status,
      historyRetentionSeconds: postgresReport.postgres.historyRetentionSeconds,
      historyRetentionHours: postgresReport.postgres.historyRetentionHours,
      latestSnapshot: postgresReport.postgres.latestSnapshot,
      latestSnapshotWithin24Hours: postgresReport.postgres.latestSnapshotWithin24Hours,
      automaticSnapshotSchedule: postgresReport.postgres.automaticSnapshotSchedule
    },
    media: {
      status: mediaReport.status,
      latestBackup: mediaReport.latestBackup,
      rpo: mediaReport.rpo,
      integrity: mediaReport.integrity,
      bucketUsage: mediaReport.bucketUsage
    },
    recoveryObjectives: {
      databaseHistoryRetentionSeconds: postgresReport.postgres.historyRetentionSeconds,
      databaseSnapshotAgeSeconds: postgresReport.postgres.latestSnapshot?.ageSeconds ?? null,
      mediaBackupAgeSeconds: mediaReport.rpo.ageSeconds,
      mediaBackupRpoTargetSeconds: mediaReport.rpo.targetSeconds,
      recoveryTimeObjectiveSeconds: null,
      recoveryTimeObjectiveStatus: "not_measured_full_restore_drill_required"
    },
    gates,
    nextActions
  });
}
