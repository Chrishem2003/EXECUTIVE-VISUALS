import test from "node:test";
import assert from "node:assert/strict";
import {buildCreativeExperimentPlans} from "../../src/core/creative-experiment-protocol.ts";

const snapshot = {
  revision: 4, currency: "USD", periodStart: "2026-12-01", periodEnd: "2026-12-07",
  creatives: [{creativeId: "ad-7", creativeName: "Opening A"}]
};
const analysis = {
  status: "ready", currentRevision: 4,
  insights: [{creativeId: "ad-7", creativeName: "Opening A", confidence: "medium", signals: ["hook_drop_off"]}]
};

test("creates deterministic, revision-bound, single-variable experiment briefs", () => {
  const first = buildCreativeExperimentPlans(snapshot, analysis, {objective: "sales"});
  const second = buildCreativeExperimentPlans(snapshot, analysis, {objective: "sales"});
  assert.equal(first.status, "drafts_for_human_review");
  assert.equal(first.generatedCount, 1);
  assert.equal(first.plans[0].planId, second.plans[0].planId);
  assert.equal(first.plans[0].source.snapshotRevision, 4);
  assert.equal(first.plans[0].singleVariable.dimension, "first_two_seconds");
  assert.equal(first.plans[0].measurement.primaryMetric, "costPerAcquisition");
  assert.equal(first.plans[0].execution.generationAuthorized, false);
  assert.equal(first.plans[0].execution.publicationAuthorized, false);
});

test("uses objective-aware measurement and caps the number of plans", () => {
  const many = {...analysis, insights: Array.from({length: 20}, (_, index) => ({
    creativeId: "ad-" + index, creativeName: "Opening " + index, signals: ["efficient_performer"], confidence: "high"
  }))};
  const manySnapshot = {...snapshot, creatives: Array.from({length: 20}, (_, index) => ({
    creativeId: "ad-" + index, creativeName: "Opening " + index
  }))};
  const result = buildCreativeExperimentPlans(manySnapshot, many, {objective: "awareness", limit: 3});
  assert.equal(result.generatedCount, 3);
  assert.equal(result.plans[0].measurement.primaryMetric, "clickThroughRatePercent");
});

test("does not create plans for unmatched or unsupported diagnostic signals", () => {
  const result = buildCreativeExperimentPlans(snapshot, {
    status: "ready", currentRevision: 4,
    insights: [{creativeId: "missing", creativeName: "Missing", signals: ["hook_drop_off"]},
      {creativeId: "ad-7", creativeName: "Opening A", signals: ["unknown_signal"]}]
  });
  assert.equal(result.status, "no_eligible_experiments");
  assert.equal(result.executionStarted, false);
});

test("rejects stale diagnostics, invalid reporting periods and unsafe limits", () => {
  assert.throws(() => buildCreativeExperimentPlans(snapshot, {...analysis, currentRevision: 3}), /exact snapshot revision/);
  assert.throws(() => buildCreativeExperimentPlans({...snapshot, periodStart: "2026-12-09"}, analysis), /valid revisioned/);
  assert.throws(() => buildCreativeExperimentPlans(snapshot, analysis, {limit: 100}), /between 1 and 50/);
});

test("keeps each hypothesis constrained to one change and never authorizes paid or public actions", () => {
  const result = buildCreativeExperimentPlans(snapshot, analysis);
  const plan = result.plans[0];
  assert.match(plan.singleVariable.instruction, /Change this dimension only/);
  assert.equal(plan.execution.generationAuthorized, false);
  assert.equal(plan.execution.budgetChangeAuthorized, false);
  assert.equal(plan.execution.publicationAuthorized, false);
  assert.ok(plan.limitations.some(item => item.includes("causality")));
});

test("deduplicates repeated signals for the same creative", () => {
  const repeated = {...analysis, insights: [...analysis.insights, ...analysis.insights]};
  const result = buildCreativeExperimentPlans(snapshot, repeated);
  assert.equal(result.generatedCount, 1);
});
