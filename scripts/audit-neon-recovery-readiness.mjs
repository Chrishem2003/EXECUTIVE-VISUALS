import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const APPROVED_NEON_RECOVERY_AUDIT_TARGET = Object.freeze({
  projectId: "hidden-boat-85273783",
  branchId: "br-rapid-cherry-bemy096c",
  branchName: "staging",
  region: "aws-us-east-2"
});

const API_ORIGIN = "https://console.neon.tech/api/v2";
const SEVEN_DAYS_SECONDS = 7 * 24 * 60 * 60;
const SIX_HOURS_SECONDS = 6 * 60 * 60;
const SNAPSHOT_FRESHNESS_MS = 24 * 60 * 60 * 1000;

function safeErrorCode(error) {
  return typeof error?.code === "string" && /^[A-Z0-9_]{1,100}$/.test(error.code)
    ? error.code
    : "NEON_RECOVERY_AUDIT_FAILED";
}

export function validateNeonRecoveryAuditTarget(env = process.env) {
  const target = APPROVED_NEON_RECOVERY_AUDIT_TARGET;
  if (env.NEON_RECOVERY_AUDIT_ENABLED !== "true" ||
      env.NEON_RECOVERY_AUDIT_CONFIRMATION !== "RUN_READ_ONLY_NEON_RECOVERY_AUDIT") {
    throw new Error("Neon recovery readiness audit requires explicit read-only staging confirmation.");
  }
  if (env.NEON_RECOVERY_PROJECT_ID !== target.projectId ||
      env.NEON_RECOVERY_BRANCH_ID !== target.branchId ||
      env.NEON_RECOVERY_REGION !== target.region) {
    throw new Error("Neon recovery audit target does not match the exact approved isolated staging project and branch.");
  }
  if (typeof env.NEON_API_KEY !== "string" || env.NEON_API_KEY.trim().length < 16) {
    throw new Error("Neon API key is required for the read-only recovery audit.");
  }
  return target;
}

function parseObject(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Neon recovery audit received an invalid " + label + " response.");
  }
  return value;
}

function parseArray(value, label) {
  if (!Array.isArray(value)) throw new Error("Neon recovery audit received an invalid " + label + " list.");
  return value;
}

export async function runNeonRecoveryReadinessAudit({
  env = process.env,
  fetchImpl = globalThis.fetch,
  now = () => new Date()
} = {}) {
  const target = validateNeonRecoveryAuditTarget(env);
  if (typeof fetchImpl !== "function") throw new Error("Neon recovery audit requires fetch.");
  const instant = now();
  if (!(instant instanceof Date) || !Number.isFinite(instant.getTime())) {
    throw new Error("Neon recovery audit clock returned an invalid date.");
  }

  async function get(path, label) {
    const response = await fetchImpl(API_ORIGIN + path, {
      method: "GET",
      headers: {
        accept: "application/json",
        authorization: "Bearer " + env.NEON_API_KEY
      },
      redirect: "error",
      signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) {
      const error = new Error("Neon " + label + " read failed (HTTP " + response.status + ").");
      error.code = "NEON_AUDIT_HTTP_" + response.status;
      throw error;
    }
    return response.json();
  }

  const projectPath = "/projects/" + encodeURIComponent(target.projectId);
  const [projectPayload, branchesPayload, snapshotsPayload, schedulePayload] = await Promise.all([
    get(projectPath, "project"),
    get(projectPath + "/branches", "branch inventory"),
    get(projectPath + "/snapshots", "snapshot inventory"),
    get(projectPath + "/branches/" + encodeURIComponent(target.branchId) + "/backup_schedule", "backup schedule")
  ]);

  const project = parseObject(projectPayload?.project, "project");
  const branches = parseArray(branchesPayload?.branches, "branch");
  const snapshots = parseArray(snapshotsPayload?.snapshots, "snapshot");
  const schedule = parseArray(schedulePayload?.schedule, "backup schedule");

  if (project.id !== target.projectId || project.region_id !== target.region) {
    throw new Error("Neon project identity or region does not match the approved staging target.");
  }
  const branch = branches.find(item => item?.id === target.branchId);
  if (!branch || branch.name !== target.branchName || branch.default !== true ||
      branch.current_state !== "ready") {
    throw new Error("Approved Neon staging branch is missing, not default, or not ready.");
  }

  const historyRetentionSeconds = Number(project.history_retention_seconds);
  if (!Number.isInteger(historyRetentionSeconds) || historyRetentionSeconds < 0) {
    throw new Error("Neon project did not return a valid PostgreSQL history retention setting.");
  }

  const branchSnapshots = snapshots
    .filter(item => item?.source_branch_id === target.branchId && typeof item.created_at === "string")
    .map(item => {
      const createdAt = Date.parse(item.created_at);
      if (!Number.isFinite(createdAt)) throw new Error("Neon returned a snapshot with an invalid creation timestamp.");
      return {
        id: item.id,
        name: item.name,
        sourceBranchId: item.source_branch_id,
        createdAt: new Date(createdAt).toISOString(),
        ageSeconds: Math.max(0, Math.floor((instant.getTime() - createdAt) / 1000)),
        manual: item.manual === true,
        fullSizeBytes: Number.isFinite(item.full_size) ? item.full_size : null,
        diffSizeBytes: Number.isFinite(item.diff_size) ? item.diff_size : null
      };
    })
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

  const latestSnapshot = branchSnapshots[0] || null;
  const snapshotFresh = latestSnapshot !== null &&
    latestSnapshot.ageSeconds * 1000 <= SNAPSHOT_FRESHNESS_MS;
  const normalizedSchedule = schedule.map(item => ({
    frequency: typeof item?.frequency === "string" ? item.frequency : "unknown",
    hour: Number.isInteger(item?.hour) ? item.hour : null,
    day: Number.isInteger(item?.day) ? item.day : null
  }));
  const childBranches = branches
    .filter(item => item?.parent_id === target.branchId)
    .map(item => ({
      id: item.id,
      name: item.name,
      state: item.current_state || "unknown",
      default: item.default === true
    }));

  const gates = [];
  if (historyRetentionSeconds < SIX_HOURS_SECONDS) {
    gates.push({ code: "POSTGRES_HISTORY_BELOW_STAGING_FLOOR", severity: "critical" });
  } else if (historyRetentionSeconds < SEVEN_DAYS_SECONDS) {
    gates.push({ code: "POSTGRES_HISTORY_BELOW_SEVEN_DAY_TARGET", severity: "warning" });
  }
  if (normalizedSchedule.length === 0) {
    gates.push({ code: "AUTOMATED_SNAPSHOT_SCHEDULE_NOT_CONFIGURED", severity: "warning" });
  }
  if (!latestSnapshot) {
    gates.push({ code: "NO_SNAPSHOT_FOR_STAGING_BRANCH", severity: "critical" });
  } else if (!snapshotFresh) {
    gates.push({ code: "LATEST_SNAPSHOT_OLDER_THAN_24_HOURS", severity: "warning" });
  }
  gates.push({ code: "OBJECT_STORAGE_OFF_PLATFORM_BACKUP_NOT_ASSESSED", severity: "warning" });
  gates.push({ code: "RECOVERY_TIME_OBJECTIVE_NOT_MEASURED", severity: "warning" });

  const hasCritical = gates.some(gate => gate.severity === "critical");
  const hasWarning = gates.length > 0;
  const report = {
    schemaVersion: 1,
    auditType: "read-only-neon-recovery-readiness",
    auditedAt: instant.toISOString(),
    provider: "neon",
    target: {
      projectId: target.projectId,
      projectName: project.name || null,
      region: project.region_id,
      branchId: target.branchId,
      branchName: branch.name,
      branchIsDefault: branch.default === true,
      branchState: branch.current_state
    },
    postgres: {
      historyRetentionSeconds,
      historyRetentionHours: Number((historyRetentionSeconds / 3600).toFixed(2)),
      sevenDayTargetMet: historyRetentionSeconds >= SEVEN_DAYS_SECONDS,
      snapshots: branchSnapshots,
      latestSnapshot,
      latestSnapshotWithin24Hours: snapshotFresh,
      automaticSnapshotSchedule: normalizedSchedule,
      childBranches
    },
    objectStorage: {
      postgresInstantRestoreIncludesObjectStorage: false,
      branchAwareObjectStorageSemantics: "separate acceptance required",
      offPlatformBackupStatus: "not_assessed"
    },
    recoveryObjectives: {
      recoveryPointObjective: "not_approved",
      recoveryTimeObjective: "not_measured"
    },
    status: hasCritical ? "blocked" : hasWarning ? "attention_required" : "ready_for_recovery_drill",
    gates
  };
  return Object.freeze(report);
}

async function main() {
  const report = await runNeonRecoveryReadinessAudit();
  const serialized = JSON.stringify(report, null, 2) + "\n";
  const outputPath = process.env.NEON_RECOVERY_AUDIT_OUTPUT;
  if (outputPath) {
    const absolute = resolve(outputPath);
    await mkdir(dirname(absolute), { recursive: true });
    await writeFile(absolute, serialized, { encoding: "utf8", flag: "wx" });
  }
  process.stdout.write(serialized);
  if (report.status === "blocked") process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    process.stderr.write("NEON_RECOVERY_READINESS_AUDIT_FAILED " + safeErrorCode(error) + "\n");
    process.exitCode = 1;
  });
}
