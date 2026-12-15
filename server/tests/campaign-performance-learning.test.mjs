import test from "node:test";
import assert from "node:assert/strict";
import { buildCampaignPerformanceLearning } from "../../src/core/campaign-performance-learning.ts";

function snapshot(revision, importedAt, start, end, values = {}) {
  const totals = { spend:100, impressions:10000, clicks:200, conversions:10, revenue:300, clickThroughRatePercent:2, returnOnAdSpend:3, costPerAcquisition:10, currency:"USD", ...values };
  return { revision, capturedAt: importedAt, report: { importedAt, periodStart:start, periodEnd:end, totals, campaigns:[
    { campaignId:"c1", campaignName:"Spring launch", ...totals }
  ] } };
}

test("compares non-overlapping campaign periods and produces bounded directional observations", () => {
  const previous = snapshot(4,"2026-11-16T10:00:00.000Z","2026-11-01","2026-11-07");
  const current = snapshot(5,"2026-11-24T10:00:00.000Z","2026-11-08","2026-11-14",{
    spend:120, impressions:12000, clicks:360, conversions:18, revenue:600,
    clickThroughRatePercent:3, returnOnAdSpend:5, costPerAcquisition:120/18
  });
  const result = buildCampaignPerformanceLearning(current,[previous]);
  assert.equal(result?.status,"comparable");
  assert.equal(result?.previousRevision,4);
  assert.equal(result?.currentRevision,5);
  assert.equal(result?.metrics.find(item=>item.key==="clickThroughRatePercent")?.interpretation,"positive");
  assert.equal(result?.metrics.find(item=>item.key==="returnOnAdSpend")?.percentChange, (5-3)/3*100);
  assert.equal(result?.campaignChanges[0].matchedBy,"id");
  assert.match(result?.caveat||"",/not causal lift or contribution profit/);
});

test("rejects currency-mismatched comparisons", () => {
  const previous=snapshot(2,"2026-11-16T10:00:00.000Z","2026-11-01","2026-11-07");
  const current=snapshot(3,"2026-11-24T10:00:00.000Z","2026-11-08","2026-11-14",{currency:"UGX"});
  assert.equal(buildCampaignPerformanceLearning(current,[previous])?.status,"currency_mismatch");
});

test("refuses overlapping reporting windows", () => {
  const previous=snapshot(2,"2026-11-16T10:00:00.000Z","2026-11-01","2026-11-10");
  const current=snapshot(3,"2026-11-24T10:00:00.000Z","2026-11-08","2026-11-14");
  assert.equal(buildCampaignPerformanceLearning(current,[previous])?.status,"period_overlap");
});

test("returns null when no earlier distinct report exists", () => {
  const current=snapshot(3,"2026-11-24T10:00:00.000Z","2026-11-08","2026-11-14");
  assert.equal(buildCampaignPerformanceLearning(current,[current]),null);
});

test("matches renamed campaigns by stable platform ID and otherwise by normalized name", () => {
  const previous=snapshot(1,"2026-11-16T10:00:00.000Z","2026-11-01","2026-11-07");
  previous.report.campaigns.push({campaignId:null,campaignName:" Retargeting   Video ",...previous.report.totals});
  const current=snapshot(2,"2026-11-24T10:00:00.000Z","2026-11-08","2026-11-14");
  current.report.campaigns.push({campaignId:"new-id",campaignName:"retargeting video",...current.report.totals});
  const result=buildCampaignPerformanceLearning(current,[previous]);
  assert.equal(result?.campaignChanges[1].matchedBy,"name");
});

test("withholds comparisons when either report lacks explicit date coverage", () => {
  const previous=snapshot(2,"2026-11-16T10:00:00.000Z",null,null);
  const current=snapshot(3,"2026-11-24T10:00:00.000Z","2026-11-08","2026-11-14");
  assert.equal(buildCampaignPerformanceLearning(current,[previous])?.status,"period_unavailable");
});
