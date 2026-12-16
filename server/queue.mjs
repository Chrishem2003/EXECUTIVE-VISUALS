import { addJobEvent, json } from "./db.mjs";

const iso = value => value instanceof Date ? value.toISOString() : new Date(value).toISOString();

function excludedJobTypes(options = {}) {
  const values = options?.excludeJobTypes ?? [];
  if (!Array.isArray(values) || values.some(value =>
    typeof value !== "string" || !value.trim() || value.length > 120
  )) {
    throw new TypeError("excludeJobTypes must contain unique non-empty job type strings no longer than 120 characters.");
  }
  if (new Set(values).size !== values.length) {
    throw new TypeError("excludeJobTypes must contain unique non-empty job type strings no longer than 120 characters.");
  }
  return values;
}

function exclusionClause(excluded) {
  return excluded.length
    ? " AND job_type NOT IN (" + excluded.map(() => "?").join(",") + ")"
    : "";
}

export function recoverExpiredJobs(db, timestamp = new Date().toISOString(), options = {}) {
  const excluded = excludedJobTypes(options);
  const expired = db.prepare(
    "SELECT id,owner_id,job_type,attempt_count,max_attempts FROM jobs WHERE status='running' AND (lease_expires_at IS NULL OR lease_expires_at<=?)" + exclusionClause(excluded)
  ).all(timestamp, ...excluded);
  let recovered = 0;
  for (const job of expired) {
    const workflowRun = job.job_type === "workflow.execute"
      ? db.prepare("SELECT status FROM workflow_runs WHERE job_id=?").get(job.id)
      : null;
    const workflowBlocked = workflowRun?.status === "blocked";
    const retryable = !workflowBlocked && job.attempt_count < job.max_attempts;
    const status = workflowBlocked ? "blocked" : retryable ? "queued" : "failed";
    const retryDelayMs = retryable ? Math.min(60000, 1000 * Math.pow(2, Math.max(0, job.attempt_count - 1))) : 0;
    const availableAt = retryable ? iso(Date.parse(timestamp) + retryDelayMs) : null;
    const details = {
      code: workflowBlocked ? "WORKFLOW_BLOCKED" : "WORKER_LEASE_EXPIRED",
      message: workflowBlocked
        ? "The workflow run is blocked and must not be requeued by worker recovery."
        : "The worker stopped renewing its execution lease before the job finished.",
      retryable,
      retryDelayMs
    };
    const changed = db.prepare(
      "UPDATE jobs SET status=?,error_json=?,updated_at=?,completed_at=?,available_at=?,lease_owner=NULL,lease_expires_at=NULL,lease_heartbeat_at=NULL WHERE id=? AND status='running' AND (lease_expires_at IS NULL OR lease_expires_at<=?)" + exclusionClause(excluded)
    ).run(status, json(details), timestamp, retryable ? null : timestamp, availableAt, job.id, timestamp, ...excluded);
    if (changed.changes !== 1) continue;
    addJobEvent(db, job.id, job.owner_id, workflowBlocked ? "job.blocked" : retryable ? "job.lease_expired_retry" : "job.lease_expired_failed", details);
    recovered++;
  }
  return recovered;
}

export function claimNextJob(db, workerId, leaseMs = 90000, timestamp = new Date().toISOString(), options = {}) {
  const excluded = excludedJobTypes(options);
  const candidate = db.prepare(
    "SELECT id FROM jobs WHERE status='queued' AND (available_at IS NULL OR available_at<=?)" + exclusionClause(excluded) + " ORDER BY created_at ASC LIMIT 1"
  ).get(timestamp, ...excluded);
  if (!candidate) return null;
  const expires = iso(Date.parse(timestamp) + leaseMs);
  const claimed = db.prepare(
    "UPDATE jobs SET status='running',progress=5,attempt_count=attempt_count+1,started_at=COALESCE(started_at,?),updated_at=?,lease_owner=?,lease_expires_at=?,lease_heartbeat_at=? WHERE id=? AND status='queued' AND (available_at IS NULL OR available_at<=?)" + exclusionClause(excluded)
  ).run(timestamp, timestamp, workerId, expires, timestamp, candidate.id, timestamp, ...excluded);
  if (claimed.changes !== 1) return null;
  return db.prepare("SELECT * FROM jobs WHERE id=? AND lease_owner=? AND status='running'").get(candidate.id, workerId) || null;
}

export function renewJobLease(db, jobId, workerId, leaseMs = 90000, timestamp = new Date().toISOString()) {
  const expires = iso(Date.parse(timestamp) + leaseMs);
  const result = db.prepare(
    "UPDATE jobs SET lease_expires_at=?,lease_heartbeat_at=?,updated_at=? WHERE id=? AND status='running' AND lease_owner=? AND lease_expires_at>?"
  ).run(expires, timestamp, timestamp, jobId, workerId, timestamp);
  return result.changes === 1;
}

export function releaseJobLease(db, jobId, workerId) {
  return db.prepare(
    "UPDATE jobs SET lease_owner=NULL,lease_expires_at=NULL,lease_heartbeat_at=NULL WHERE id=? AND lease_owner=?"
  ).run(jobId, workerId).changes === 1;
}

export function completeJob(db, jobId, workerId, output, timestamp = new Date().toISOString()) {
  const result = db.prepare(
    "UPDATE jobs SET status='succeeded',progress=100,output_json=?,updated_at=?,completed_at=?,available_at=NULL,lease_owner=NULL,lease_expires_at=NULL,lease_heartbeat_at=NULL WHERE id=? AND status='running' AND lease_owner=? AND lease_expires_at>?"
  ).run(json(output), timestamp, timestamp, jobId, workerId, timestamp);
  if (result.changes !== 1) return false;
  const job = db.prepare("SELECT owner_id FROM jobs WHERE id=?").get(jobId);
  if (job) addJobEvent(db, jobId, job.owner_id, "job.succeeded", { output });
  return true;
}
