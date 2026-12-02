import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const APPROVED_NEON_PITR_TARGET = Object.freeze({
  projectId: "hidden-boat-85273783",
  branchId: "br-rapid-cherry-bemy096c",
  branchName: "staging",
  region: "aws-us-east-2"
});
const API_ORIGIN = "https://console.neon.tech/api/v2";
const NAME_PREFIX = "ev-pitr-drill-";
const MAX_WAIT_MS = 5 * 60 * 1000;
const POLL_INTERVAL_MS = 5000;

export function validateNeonPitrRehearsalConfig(env = process.env, now = new Date()) {
  const target = APPROVED_NEON_PITR_TARGET;
  if (env.NEON_PITR_REHEARSAL_ENABLED !== "true" ||
      env.NEON_PITR_REHEARSAL_CONFIRMATION !== "CREATE_AND_DELETE_ONE_DISPOSABLE_STAGING_BRANCH") {
    throw new Error("PITR rehearsal requires explicit disposable staging branch creation and cleanup confirmation.");
  }
  if (env.NEON_PITR_PROJECT_ID !== target.projectId ||
      env.NEON_PITR_PARENT_BRANCH_ID !== target.branchId ||
      env.NEON_PITR_REGION !== target.region) {
    throw new Error("PITR rehearsal target does not match the exact approved isolated staging project and branch.");
  }
  if (typeof env.NEON_API_KEY !== "string" || env.NEON_API_KEY.trim().length < 16) {
    throw new Error("Neon API key is required.");
  }
  const timestamp = env.NEON_PITR_REHEARSAL_TIMESTAMP;
  const parsed = Date.parse(timestamp || "");
  if (!Number.isFinite(parsed) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(timestamp)) {
    throw new Error("PITR rehearsal timestamp must be an explicit UTC RFC 3339 timestamp.");
  }
  if (!(now instanceof Date) || !Number.isFinite(now.getTime()) || parsed >= now.getTime()) {
    throw new Error("PITR rehearsal timestamp must be earlier than the current time.");
  }
  return { ...target, timestamp: new Date(parsed).toISOString() };
}

function safeErrorCode(error) {
  return typeof error?.code === "string" && /^[A-Z0-9_]{1,100}$/.test(error.code)
    ? error.code : "NEON_PITR_REHEARSAL_FAILED";
}

export async function runNeonPitrBranchRehearsal({
  env = process.env,
  fetchImpl = globalThis.fetch,
  now = () => new Date(),
  sleep = ms => new Promise(resolveSleep => setTimeout(resolveSleep, ms)),
  maxWaitMs = MAX_WAIT_MS,
  pollIntervalMs = POLL_INTERVAL_MS
} = {}) {
  const startedAt = now();
  const target = validateNeonPitrRehearsalConfig(env, startedAt);
  if (typeof fetchImpl !== "function") throw new Error("PITR rehearsal requires fetch.");
  if (!Number.isInteger(maxWaitMs) || maxWaitMs < 0 || !Number.isInteger(pollIntervalMs) || pollIntervalMs < 1) {
    throw new Error("PITR rehearsal polling configuration is invalid.");
  }

  const runToken = randomUUID().replaceAll("-", "").slice(0, 12);
  const branchName = NAME_PREFIX + startedAt.toISOString().replace(/[-:.TZ]/g, "").slice(0, 14) + "-" + runToken;
  const projectPath = "/projects/" + encodeURIComponent(target.projectId);
  const parentPath = projectPath + "/branches/" + encodeURIComponent(target.branchId);
  let createdBranch = null;
  let creationAttempted = false;
  let cleanupConfirmed = false;
  let cleanupErrorCode = null;
  let operationErrorCode = null;
  let lastObservedState = null;

  async function request(method, path, body, label) {
    let response;
    try {
      response = await fetchImpl(API_ORIGIN + path, {
        method,
        headers: {
          accept: "application/json",
          authorization: "Bearer " + env.NEON_API_KEY,
          ...(body ? { "content-type": "application/json" } : {})
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        redirect: "error",
        signal: AbortSignal.timeout(20000)
      });
    } catch (error) {
      error.code = error.code || "NEON_" + label.toUpperCase().replaceAll(" ", "_") + "_NETWORK_ERROR";
      throw error;
    }
    if (!response.ok) {
      const error = new Error("Neon " + label + " failed (HTTP " + response.status + ").");
      error.code = "NEON_" + label.toUpperCase().replaceAll(" ", "_") + "_HTTP_" + response.status;
      throw error;
    }
    if (response.status === 204) return {};
    return response.json();
  }

  async function findByExactName() {
    const payload = await request("GET", projectPath + "/branches", null, "branch reconciliation");
    if (!Array.isArray(payload?.branches)) throw new Error("Neon branch reconciliation returned an invalid list.");
    const matches = payload.branches.filter(item => item?.name === branchName);
    if (matches.length > 1) throw new Error("Multiple branches match the unique PITR rehearsal name.");
    return matches[0] || null;
  }

  async function reconcileCreationFailure(originalError) {
    // POST is non-idempotent: never retry it. Reconcile by the unique name instead.
    try {
      const found = await findByExactName();
      if (found && found.parent_id === target.branchId && found.id) {
        createdBranch = { id: found.id, name: found.name, parentId: found.parent_id };
        return;
      }
    } catch {
      // Keep the original failure. An unverified branch is never deleted.
    }
    throw originalError;
  }

  const report = {
    schemaVersion: 1,
    drillType: "neon-staging-pitr-historical-branch-rehearsal",
    target: {
      projectId: target.projectId,
      region: target.region,
      parentBranchId: target.branchId,
      parentBranchName: target.branchName
    },
    requestedRestorePoint: target.timestamp,
    rehearsalBranchName: branchName,
    branchCreated: false,
    branchReachedReady: false,
    branchDeleted: false,
    branchId: null,
    observedParentLsn: null,
    databaseLogicalChecksums: "not_run_no_compute_endpoint",
    objectStorageRecovery: "not_part_of_postgres_pitr",
    recoveryTimeSeconds: null,
    status: "started",
    errors: []
  };

  try {
    const projectPayload = await request("GET", projectPath, null, "project preflight");
    const project = projectPayload?.project;
    if (!project || project.id !== target.projectId || project.region_id !== target.region) {
      throw new Error("PITR rehearsal project identity or region does not match the approved staging target.");
    }
    const parentPayload = await request("GET", parentPath, null, "parent branch preflight");
    const parent = parentPayload?.branch;
    if (!parent || parent.id !== target.branchId || parent.name !== target.branchName ||
        parent.default !== true || parent.current_state !== "ready") {
      throw Object.assign(new Error("PITR rehearsal parent is not the exact ready default staging branch."), { code: "NEON_PITR_PARENT_NOT_READY" });
    }
    const retentionSeconds = Number(project.history_retention_seconds);
    const ageSeconds = Math.floor((startedAt.getTime() - Date.parse(target.timestamp)) / 1000);
    if (!Number.isInteger(retentionSeconds) || retentionSeconds <= 0 || ageSeconds < 1 || ageSeconds > retentionSeconds) {
      throw Object.assign(new Error("Requested PITR timestamp is outside the currently observed PostgreSQL history window."), { code: "NEON_PITR_HISTORY_OUT_OF_RANGE" });
    }
    report.historyRetentionSeconds = retentionSeconds;
    report.restorePointAgeSeconds = ageSeconds;

    creationAttempted = true;
    try {
      const created = await request("POST", projectPath + "/branches", {
        branch: {
          name: branchName,
          parent_id: target.branchId,
          parent_timestamp: target.timestamp,
          init_source: "parent-data"
        }
      }, "historical branch creation");
      const item = created?.branch;
      if (!item?.id || item.name !== branchName || item.parent_id !== target.branchId) {
        throw new Error("Neon did not confirm the exact PITR rehearsal branch identity.");
      }
      createdBranch = { id: item.id, name: item.name, parentId: item.parent_id };
    } catch (error) {
      await reconcileCreationFailure(error);
    }

    report.branchCreated = true;
    report.branchId = createdBranch.id;
    report.status = "branch_initializing";
    const deadline = Date.now() + maxWaitMs;
    while (true) {
      const payload = await request("GET", projectPath + "/branches/" + encodeURIComponent(createdBranch.id), null, "branch readiness");
      const item = payload?.branch;
      if (!item || item.id !== createdBranch.id || item.name !== branchName || item.parent_id !== target.branchId) {
        throw new Error("PITR rehearsal branch identity changed during readiness polling.");
      }
      lastObservedState = item.current_state || "unknown";
      report.observedBranchState = lastObservedState;
      report.observedParentLsn = item.parent_lsn || null;
      if (lastObservedState === "ready") {
        report.branchReachedReady = true;
        report.status = "branch_ready";
        break;
      }
      if (["failed", "deleted"].includes(lastObservedState)) {
        throw new Error("PITR rehearsal branch entered terminal state " + lastObservedState + ".");
      }
      if (Date.now() >= deadline) throw new Error("PITR rehearsal branch did not become ready before timeout.");
      await sleep(Math.min(pollIntervalMs, Math.max(1, deadline - Date.now())));
    }
  } catch (error) {
    operationErrorCode = safeErrorCode(error);
    report.errors.push(operationErrorCode);
  } finally {
    if (creationAttempted && createdBranch?.id) {
      try {
        const payload = await request("GET", projectPath + "/branches/" + encodeURIComponent(createdBranch.id), null, "cleanup identity verification");
        const item = payload?.branch;
        if (!item || item.id !== createdBranch.id || item.name !== branchName || item.parent_id !== target.branchId) {
          throw new Error("PITR cleanup refused because the branch identity or parent could not be verified.");
        }
        let deleteResponseError = null;
        try {
          await request("DELETE", projectPath + "/branches/" + encodeURIComponent(createdBranch.id), null, "disposable branch cleanup");
        } catch (error) {
          deleteResponseError = error;
        }
        const cleanupDeadline = Date.now() + maxWaitMs;
        while (true) {
          const list = await request("GET", projectPath + "/branches", null, "cleanup confirmation");
          if (!Array.isArray(list?.branches)) throw new Error("PITR cleanup confirmation returned an invalid branch inventory.");
          if (!list.branches.some(item => item?.id === createdBranch.id)) {
            cleanupConfirmed = true;
            report.branchDeleted = true;
            break;
          }
          const deleteCode = deleteResponseError?.code;
          const ambiguousDelete = deleteResponseError &&
            (String(deleteCode || "").includes("NETWORK_ERROR") ||
             ["ECONNRESET", "ETIMEDOUT", "ECONNREFUSED", "EPIPE", "ENOTFOUND", "UND_ERR_CONNECT_TIMEOUT"].includes(deleteCode));
          if (deleteResponseError && !ambiguousDelete) throw deleteResponseError;
          if (Date.now() >= cleanupDeadline) {
            if (deleteResponseError) throw deleteResponseError;
            throw new Error("PITR disposable branch deletion remains pending after the cleanup timeout.");
          }
          await sleep(Math.min(pollIntervalMs, Math.max(1, cleanupDeadline - Date.now())));
        }
      } catch (error) {
        cleanupErrorCode = safeErrorCode(error);
        report.errors.push(cleanupErrorCode);
      }
    }
  }

  const finishedAt = now();
  report.completedAt = finishedAt.toISOString();
  report.recoveryTimeSeconds = Math.max(0, Number(((finishedAt.getTime() - startedAt.getTime()) / 1000).toFixed(3)));
  report.cleanupConfirmed = cleanupConfirmed;
  report.status = cleanupErrorCode ? "failed_cleanup_unconfirmed" : operationErrorCode ? "failed" :
    cleanupConfirmed && report.branchReachedReady ? "pitr_branch_rehearsal_passed" : "cleanup_unconfirmed";
  if (report.status !== "pitr_branch_rehearsal_passed") {
    const error = new Error("Neon PITR branch rehearsal did not pass all branch creation, readiness and cleanup checks.");
    error.code = cleanupErrorCode || operationErrorCode || "NEON_PITR_REHEARSAL_INCOMPLETE";
    error.report = report;
    throw error;
  }
  return Object.freeze(report);
}

async function main() {
  const report = await runNeonPitrBranchRehearsal();
  const serialized = JSON.stringify(report, null, 2) + "\n";
  const outputPath = process.env.NEON_PITR_REHEARSAL_OUTPUT;
  if (outputPath) {
    const absolute = resolve(outputPath);
    await mkdir(dirname(absolute), { recursive: true });
    await writeFile(absolute, serialized, { encoding: "utf8", flag: "wx" });
  }
  process.stdout.write(serialized);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(async error => {
    process.stderr.write("NEON_PITR_REHEARSAL_FAILED " + safeErrorCode(error) + "\\n");
    if (error.report) {
      process.stderr.write(JSON.stringify(error.report) + "\\n");
      const outputPath = process.env.NEON_PITR_REHEARSAL_OUTPUT;
      if (outputPath) {
        try {
          const absolute = resolve(outputPath);
          await mkdir(dirname(absolute), { recursive: true });
          await writeFile(absolute, JSON.stringify(error.report, null, 2) + "\\n", { encoding: "utf8", flag: "wx" });
        } catch (writeError) {
          process.stderr.write("NEON_PITR_EVIDENCE_WRITE_FAILED " + safeErrorCode(writeError) + "\\n");
        }
      }
    }
    process.exitCode = 1;
  });
}
