import test from "node:test";
import assert from "node:assert/strict";
import { buildCreativeIntelligenceMemory } from "../../src/core/creative-intelligence-memory.ts";
const now = "2026-12-31T12:00:00.000Z";
const learning = (overrides = {}) => ({
  id: "learning-1", status: "approved", approvedBy: "owner-1", approvedAt: "2026-12-01T12:00:00.000Z",
  expiresAt: "2027-05-30T12:00:00.000Z", campaignId: "campaign-1", insightId: "insight-1",
  sourceReportId: "report-1", sourcePlatform: "meta", sourcePeriod: { start: "2026-11-01", end: "2026-11-07" },
  metric: "conversionRate", value: 2.4, confidence: "high", creativeElements: { hooks: ["Problem-first"] },
  ...overrides
});
test("includes only owner-approved, traceable, current project learnings", () => {
  const result = buildCreativeIntelligenceMemory({ approvedLearnings: [learning()], now });
  assert.equal(result.status, "ready");
  assert.equal(result.scope, "current_project_only");
  assert.equal(result.entries.length, 1);
  assert.equal(result.entries[0].source.reportId, "report-1");
  assert.match(result.entries[0].guidance, /hypothesis/);
});
test("excludes unapproved, untraceable, weak and expired records", () => {
  const result = buildCreativeIntelligenceMemory({ approvedLearnings: [
    learning({ status: "pending_approval", id: "draft" }),
    learning({ sourceReportId: null, id: "no-source" }),
    learning({ confidence: "low", id: "weak" }),
    learning({ expiresAt: "2026-12-01T00:00:00.000Z", id: "expired" })
  ], now });
  assert.equal(result.entries.length, 0);
  assert.deepEqual(result.excluded.map(item => item.reason), ["not_approved", "missing_lineage", "low_confidence", "expired"]);
});
test("uses a 180-day fallback expiry for legacy approved records with lineage", () => {
  const record = learning({ expiresAt: undefined });
  const result = buildCreativeIntelligenceMemory({ approvedLearnings: [record], now });
  assert.equal(result.entries[0].expiresAt, "2027-05-30T12:00:00.000Z");
});
test("enforces bounded inputs and deterministic recency ordering", () => {
  const result = buildCreativeIntelligenceMemory({ approvedLearnings: [
    learning({ id: "older", approvedAt: "2026-11-01T00:00:00.000Z" }),
    learning({ id: "newer", approvedAt: "2026-12-20T00:00:00.000Z" })
  ], now, limit: 1 });
  assert.deepEqual(result.entries.map(item => item.id), ["newer"]);
  assert.throws(() => buildCreativeIntelligenceMemory({ approvedLearnings: [], now, limit: 0 }), RangeError);
});
