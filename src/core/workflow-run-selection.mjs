/** Normalize the server's newest-first workflow run history without trusting malformed entries. */
export function normalizeWorkflowRunHistory(runs) {
  if (!Array.isArray(runs)) return [];
  return runs
    .filter(run => run && typeof run === "object" && typeof run.id === "string" && run.id.trim().length > 0)
    .slice(0, 50)
    .map(run => ({
      id: run.id.trim(),
      status: typeof run.status === "string" ? run.status : "unknown",
      ...(typeof run.created_at === "string" ? { created_at: run.created_at } : {}),
      ...(typeof run.updated_at === "string" ? { updated_at: run.updated_at } : {})
    }));
}

const ACTIVE_STATUSES = new Set(["queued", "running", "processing"]);
const REVIEW_STATUSES = new Set(["awaiting_approval", "blocked", "needs_input", "partial"]);
const COMPLETED_STATUSES = new Set(["completed", "succeeded"]);
const FAILED_STATUSES = new Set(["failed", "error"]);
const CANCELLED_STATUSES = new Set(["cancelled", "canceled"]);

function bucket(status) {
  const normalized = String(status || "unknown").trim().toLowerCase();
  if (ACTIVE_STATUSES.has(normalized)) return "active";
  if (REVIEW_STATUSES.has(normalized)) return "review";
  if (COMPLETED_STATUSES.has(normalized)) return "completed";
  if (FAILED_STATUSES.has(normalized)) return "failed";
  if (CANCELLED_STATUSES.has(normalized)) return "cancelled";
  return "other";
}

/** Summarize the bounded, normalized run history for customer-facing filters. */
export function summarizeWorkflowRunHistory(runs) {
  const summary = { all: 0, active: 0, review: 0, completed: 0, failed: 0, cancelled: 0, other: 0 };
  for (const run of normalizeWorkflowRunHistory(runs)) {
    summary.all += 1;
    summary[bucket(run.status)] += 1;
  }
  return summary;
}

/** Filter a newest-first workflow history without changing its ordering or identities. */
export function filterWorkflowRunHistory(runs, filter = "all") {
  const normalized = normalizeWorkflowRunHistory(runs);
  if (filter === "all") return normalized;
  if (!["active", "review", "completed", "failed", "cancelled", "other"].includes(filter)) return normalized;
  return normalized.filter(run => bucket(run.status) === filter);
}

/** Return the newest valid run identifier from the API's newest-first run list. */
export function getLatestWorkflowRunId(runs) {
  return normalizeWorkflowRunHistory(runs)[0]?.id || "";
}
