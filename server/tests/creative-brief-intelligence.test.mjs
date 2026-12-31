import test from "node:test";
import assert from "node:assert/strict";
import { compileCreativeBriefIntelligence } from "../../src/core/creative-brief-intelligence.ts";
const now = "2027-01-01T12:00:00.000Z";
const campaign = { objective: "sales", audience: "Urban commuters", productOrService: "Reusable bottle", offer: "10% launch offer", primaryCta: "Shop now" };
const memory = (overrides = {}) => ({
  id: "memory-1", source: { reportId: "report-1", platform: "meta" }, expiresAt: "2027-05-30T12:00:00.000Z",
  learning: { metric: "conversionRate", value: 2.4, confidence: "high", creativeElements: { hook: ["Problem first"] } }, ...overrides
});
test("compiles a sales brief into measurable direction and traceable hypotheses", () => {
  const result = compileCreativeBriefIntelligence({ campaign, creativeMemory: [memory()], now });
  assert.equal(result.status, "ready_for_human_review");
  assert.equal(result.measurement.primaryFocus, "purchases_or_purchase_value");
  assert.equal(result.learningHypotheses.length, 1);
  assert.equal(result.learningHypotheses[0].sourceReportId, "report-1");
  assert.equal(result.learningHypotheses[0].creativeElements.hook[0], "Problem first");
  assert.equal(result.experimentDesign.importedObservationalDataIsDirectionalOnly, true);
  assert.equal(result.humanReview.requiredBeforeProduction, true);
});
test("excludes expired or incomplete learning records and never invents a winner", () => {
  const result = compileCreativeBriefIntelligence({ campaign, creativeMemory: [
    memory({ expiresAt: "2026-12-31T00:00:00.000Z" }),
    memory({ id: "missing-lineage", source: { platform: "meta" } })
  ], now });
  assert.equal(result.learningHypotheses.length, 0);
  assert.equal(result.excludedLearningCount, 2);
  assert.match(result.experimentDesign.recommendation, /baseline/);
});
test("flags incomplete briefs and maps each supported objective to a measurement focus", () => {
  const objectives = {
    sales: "purchases_or_purchase_value", leads: "qualified_leads", traffic: "landing_page_views",
    awareness: "unique_reach", engagement: "meaningful_engagements", app_installs: "attributed_installs"
  };
  for (const [objective, primaryFocus] of Object.entries(objectives)) {
    const result = compileCreativeBriefIntelligence({ campaign: { objective }, now });
    assert.equal(result.measurement.primaryFocus, primaryFocus);
    assert.equal(result.status, "needs_brief_detail");
    assert.ok(result.brief.missingFields.length >= 3);
  }
});
test("rejects malformed objective, timestamp and unbounded memory input", () => {
  assert.throws(() => compileCreativeBriefIntelligence({ campaign: { objective: "unknown" }, now }), /supported campaign objective/);
  assert.throws(() => compileCreativeBriefIntelligence({ campaign, now: "bad" }), /valid strategy timestamp/);
  assert.throws(() => compileCreativeBriefIntelligence({ campaign, creativeMemory: Array(101).fill(memory()), now }), RangeError);
});
