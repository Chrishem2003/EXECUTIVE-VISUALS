import test from "node:test";
import assert from "node:assert/strict";
import { buildCommercialLaunchGateReport, COMMERCIAL_LAUNCH_GATE_IDS } from "../../src/core/commercial-launch-gates.mjs";
const now = Date.parse("2026-12-31T12:00:00.000Z");
const evidence = id => ({ status: "passed", summary: id + " verified in isolated staging", evidenceRef: "staging-evidence:" + id, verifiedAt: "2026-12-30T12:00:00.000Z" });

test("missing evidence leaves every commercial launch gate not-run", () => {
  const report = buildCommercialLaunchGateReport({ now });
  assert.equal(report.decision, "review_required");
  assert.equal(report.counts.notRun, 8);
  assert.equal(report.policy.allRequiredGatesPassed, false);
  assert.equal(report.policy.humanReleaseApprovalGranted, false);
  assert.equal(report.policy.productionDeploymentAuthorized, false);
  assert.equal(report.policy.paidProviderExecutionAuthorized, false);
  assert.ok(report.checks.every(check => check.status === "not_run"));
});

test("complete fresh attributable evidence reaches human release review only", () => {
  const gates = Object.fromEntries(COMMERCIAL_LAUNCH_GATE_IDS.map(id => [id, evidence(id)]));
  const report = buildCommercialLaunchGateReport({ gates, now });
  assert.equal(report.decision, "ready_for_human_release_review");
  assert.equal(report.counts.passed, 8);
  assert.equal(report.policy.allRequiredGatesPassed, true);
  assert.equal(report.policy.humanReleaseApprovalGranted, false);
  assert.equal(report.policy.productionDeploymentAuthorized, false);
  assert.equal(report.policy.paidProviderExecutionAuthorized, false);
  assert.equal(report.policy.billingMutationAuthorized, false);
  assert.equal(report.policy.databaseMigrationAuthorized, false);
});

test("missing reference and invalid or future timestamps cannot be passed", () => {
  const report = buildCommercialLaunchGateReport({ now, gates: {
    worker_recovery: { status: "passed", summary: "claimed complete", verifiedAt: "2026-12-30T12:00:00Z" },
    provider_matrix: { ...evidence("provider_matrix"), verifiedAt: "not-a-date" },
    private_storage: { ...evidence("private_storage"), verifiedAt: "2027-01-01T00:00:00Z" },
  } });
  assert.equal(report.decision, "blocked");
  assert.equal(report.counts.blocked, 3);
  assert.ok(report.checks.filter(check => check.status === "blocked").every(check => check.findings[0].code === "LAUNCH_EVIDENCE_INVALID"));
});

test("stale evidence requires review and does not count as a pass", () => {
  const gates = Object.fromEntries(COMMERCIAL_LAUNCH_GATE_IDS.map(id => [id, evidence(id)]));
  gates.backup_restore = { ...evidence("backup_restore"), verifiedAt: "2026-10-01T00:00:00.000Z" };
  const report = buildCommercialLaunchGateReport({ gates, now });
  assert.equal(report.decision, "review_required");
  assert.equal(report.counts.review, 1);
  assert.equal(report.checks.find(check => check.id === "backup_restore").findings[0].code, "LAUNCH_EVIDENCE_STALE");
});

test("expired evidence cannot pass and a blocked gate dominates", () => {
  const gates = Object.fromEntries(COMMERCIAL_LAUNCH_GATE_IDS.map(id => [id, evidence(id)]));
  gates.billing_webhooks = { ...evidence("billing_webhooks"), expiresAt: "2026-12-31T11:59:59.000Z" };
  gates.cost_reconciliation = { status: "blocked", summary: "Actual cost settlement evidence missing" };
  const report = buildCommercialLaunchGateReport({ gates, now });
  assert.equal(report.decision, "blocked");
  assert.equal(report.counts.blocked, 2);
  assert.equal(report.policy.allRequiredGatesPassed, false);
});

test("untrusted extra keys are ignored and supplied evidence is not mutated", () => {
  const supplied = { ...evidence("worker_recovery") };
  const report = buildCommercialLaunchGateReport({ now, gates: { worker_recovery: supplied, production_deploy: { status: "passed" } } });
  assert.equal(report.checks.length, 8);
  assert.equal(report.checks.find(check => check.id === "worker_recovery").status, "passed");
  assert.equal(supplied.status, "passed");
});

test("invalid clock and unbounded freshness settings are rejected", () => {
  assert.throws(() => buildCommercialLaunchGateReport({ now: NaN }), /clock or evidence freshness/);
  assert.throws(() => buildCommercialLaunchGateReport({ now, maxEvidenceAgeMs: 31 * 24 * 60 * 60 * 1000 }), /clock or evidence freshness/);
});
