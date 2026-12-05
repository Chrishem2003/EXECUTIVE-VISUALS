import test from "node:test";
import assert from "node:assert/strict";
import { normalizeAgencyEngagements } from "../../src/core/agency-engagements.mjs";
import { assessAgencyEngagement, buildAgencyActionPlan, formatAgencyActionPlanCsv } from "../../src/core/agency-action-plan.mjs";

const sample = (overrides = {}) => ({
  id: "eng-1", clientName: "Northstar Foods", engagementName: "Holiday campaign", contactEmail: "",
  currency: "UGX", quotedFee: 5000000, productionBudget: 1800000, actualCosts: 1200000, paidToDate: 2500000,
  dueDate: "2026-12-20", stage: "active", invoiceStatus: "part-paid", scope: "Campaign production",
  deliverables: [{ id: "d1", name: "Hero film", channel: "YouTube", dueDate: "2026-12-15", status: "in-review", revisionAllowance: 2, revisionsUsed: 1 }],
  ...overrides
});

test("builds a prioritized action queue for overdue receivables, budget overruns and late delivery", () => {
  const [engagement] = normalizeAgencyEngagements([sample({
    invoiceStatus: "overdue", actualCosts: 2200000, dueDate: "2026-12-01",
    deliverables: [{ id: "d1", name: "Hero film", channel: "YouTube", dueDate: "2026-12-02", status: "in-review", revisionAllowance: 2, revisionsUsed: 1 }]
  })]);
  const result = assessAgencyEngagement(engagement, "2026-12-05");
  assert.equal(result.health, "critical");
  assert.ok(result.actions.some(item => item.code === "overdue-receivable" && item.priority === "critical"));
  assert.ok(result.actions.some(item => item.code === "budget-overrun"));
  assert.ok(result.actions.some(item => item.code === "engagement-overdue"));
  assert.ok(result.actions.some(item => item.code === "deliverable-overdue"));
  assert.equal(result.actions[0].priority, "critical");
});

test("flags low margin, revision overrun and active work without a delivery plan", () => {
  const [lowMargin] = normalizeAgencyEngagements([sample({
    quotedFee: 1000, actualCosts: 900, productionBudget: 2000,
    deliverables: [{ id: "d1", name: "Cutdown", channel: "Reels", dueDate: "", status: "in-review", revisionAllowance: 1, revisionsUsed: 3 }]
  })]);
  const result = assessAgencyEngagement(lowMargin, "2026-12-05");
  assert.ok(result.actions.some(item => item.code === "low-margin"));
  assert.ok(result.actions.some(item => item.code === "revision-overrun"));

  const [withoutDeliverables] = normalizeAgencyEngagements([sample({ deliverables: [] })]);
  assert.ok(assessAgencyEngagement(withoutDeliverables, "2026-12-05").actions.some(item => item.code === "missing-delivery-plan"));
});

test("does not flag completed deliverables and recognizes due-soon work", () => {
  const [engagement] = normalizeAgencyEngagements([sample({
    dueDate: "2026-12-20", stage: "active",
    deliverables: [
      { id: "d1", name: "Approved hero", channel: "YouTube", dueDate: "2026-12-04", status: "delivered", revisionAllowance: 2, revisionsUsed: 2 },
      { id: "d2", name: "Social cutdown", channel: "Reels", dueDate: "2026-12-07", status: "in-progress", revisionAllowance: 2, revisionsUsed: 0 }
    ]
  })]);
  const result = assessAgencyEngagement(engagement, "2026-12-05");
  assert.equal(result.overdueDeliverables, 0);
  assert.ok(result.actions.some(item => item.code === "deliverable-due-soon"));
  assert.ok(!result.actions.some(item => item.code === "deliverable-overdue"));
});

test("keeps portfolio action summaries separated by currency", () => {
  const engagements = normalizeAgencyEngagements([
    sample({ id: "ugx-1", invoiceStatus: "overdue" }),
    sample({ id: "usd-1", currency: "USD", quotedFee: 100, actualCosts: 120, paidToDate: 20, invoiceStatus: "overdue" })
  ]);
  const plan = buildAgencyActionPlan(engagements, "2026-12-05");
  assert.equal(plan.engagementsAnalyzed, 2);
  assert.equal(plan.currencySummaries.length, 2);
  assert.equal(plan.currencySummaries.find(item => item.currency === "UGX").engagements, 1);
  assert.equal(plan.currencySummaries.find(item => item.currency === "USD").engagements, 1);
  assert.equal(plan.health.critical, 2);
});

test("rejects invalid as-of dates and exports formula-safe action CSV", () => {
  const [engagement] = normalizeAgencyEngagements([sample({ clientName: "=HYPERLINK(\"https://bad\")", invoiceStatus: "overdue" })]);
  assert.throws(() => assessAgencyEngagement(engagement, "2026-02-30"), /real calendar date/i);
  const csv = formatAgencyActionPlanCsv(buildAgencyActionPlan([engagement], "2026-12-05"));
  assert.match(csv, /'=HYPERLINK/);
  assert.match(csv, /Recommended next step/);
});
