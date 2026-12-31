const REQUIRED_GATES = Object.freeze([
  ["worker_recovery", "Durable worker recovery and lease safety"],
  ["provider_matrix", "Supported provider and model execution matrix"],
  ["private_storage", "Private storage round-trip and tenant isolation"],
  ["postgres_cutover", "Hosted PostgreSQL cutover and rollback evidence"],
  ["billing_webhooks", "Subscription checkout and webhook reconciliation"],
  ["cost_reconciliation", "Provider actual-cost and customer-credit reconciliation"],
  ["c2pa_provenance", "Cryptographic provenance verification and export lineage"],
  ["backup_restore", "Backup restore exercise and operational alerting"],
]);
const STATUSES = new Set(["passed", "review", "blocked", "not_run"]);
const MAX_EVIDENCE_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const text = (value, limit) => typeof value === "string" ? value.trim().slice(0, limit) : "";
function normalizeEvidence(id, label, value, now, maxAgeMs) {
  const status = STATUSES.has(value?.status) ? value.status : "not_run";
  const summary = text(value?.summary, 500) || (status === "not_run" ? "Not run — no verified evidence supplied." : "Evidence supplied without a summary.");
  const evidenceRef = text(value?.evidenceRef, 240);
  const verifiedAt = text(value?.verifiedAt, 40);
  const expiresAt = text(value?.expiresAt, 40);
  const findings = Array.isArray(value?.findings) ? value.findings.slice(0, 20).map(item => ({
    code: text(item?.code, 80) || "UNSPECIFIED",
    detail: text(item?.detail, 500),
  })) : [];
  let effectiveStatus = status;
  let effectiveSummary = summary;
  if (status === "passed") {
    const verifiedMs = Date.parse(verifiedAt);
    const expiryMs = expiresAt ? Date.parse(expiresAt) : null;
    if (!evidenceRef || !Number.isFinite(verifiedMs) || verifiedMs > now || (expiryMs !== null && (!Number.isFinite(expiryMs) || expiryMs <= now))) {
      effectiveStatus = "blocked";
      effectiveSummary = "A pass requires a source reference, valid verification time and non-expired evidence.";
      findings.unshift({ code: "LAUNCH_EVIDENCE_INVALID", detail: "The supplied pass cannot be accepted as current, attributable evidence." });
    } else if (now - verifiedMs > maxAgeMs) {
      effectiveStatus = "review";
      effectiveSummary = "Evidence is older than the permitted freshness window and must be re-verified.";
      findings.unshift({ code: "LAUNCH_EVIDENCE_STALE", detail: "Refresh the evidence before considering a launch decision." });
    }
  }
  return {
    id, label, required: true, status: effectiveStatus, summary: effectiveSummary, findings,
    ...(evidenceRef ? { evidenceRef } : {}),
    ...(verifiedAt ? { verifiedAt } : {}),
    ...(expiresAt ? { expiresAt } : {}),
  };
}
/** Evidence-only commercial release checklist; it never performs a consequential action. */
export function buildCommercialLaunchGateReport({ gates = {}, now = Date.now(), maxEvidenceAgeMs = MAX_EVIDENCE_AGE_MS } = {}) {
  if (!Number.isFinite(now) || !Number.isSafeInteger(maxEvidenceAgeMs) || maxEvidenceAgeMs < 0 || maxEvidenceAgeMs > MAX_EVIDENCE_AGE_MS) {
    throw new TypeError("Commercial launch gate clock or evidence freshness window is invalid.");
  }
  const checks = REQUIRED_GATES.map(([id, label]) => normalizeEvidence(id, label, gates[id], now, maxEvidenceAgeMs));
  const counts = {
    passed: checks.filter(item => item.status === "passed").length,
    review: checks.filter(item => item.status === "review").length,
    blocked: checks.filter(item => item.status === "blocked").length,
    notRun: checks.filter(item => item.status === "not_run").length,
    total: checks.length,
  };
  const allRequiredGatesPassed = counts.passed === checks.length;
  const decision = counts.blocked ? "blocked" : allRequiredGatesPassed ? "ready_for_human_release_review" : "review_required";
  return Object.freeze({
    schemaVersion: 1, decision, checks, counts,
    policy: Object.freeze({
      allRequiredGatesPassed,
      humanReleaseApprovalGranted: false,
      productionDeploymentAuthorized: false,
      paidProviderExecutionAuthorized: false,
      billingMutationAuthorized: false,
      databaseMigrationAuthorized: false,
      missingEvidenceFailsClosed: true,
    }),
  });
}
export const COMMERCIAL_LAUNCH_GATE_IDS = Object.freeze(REQUIRED_GATES.map(([id]) => id));
