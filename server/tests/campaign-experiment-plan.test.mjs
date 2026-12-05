import test from "node:test";
import assert from "node:assert/strict";
import { parseCampaignPerformanceCsv } from "../../src/core/campaign-performance-import.ts";
import { buildCampaignExperimentPlan, DEFAULT_CAMPAIGN_EXPERIMENT_THRESHOLDS } from "../../src/core/campaign-experiment-plan.ts";

const csv = [
  "Campaign ID,Campaign,Impressions,Clicks,Spend,Conversions,Revenue,Currency",
  "a,Weak hook,12000,60,120,3,90,USD",
  "b,Strong reach no sale,9000,180,240,0,0,USD",
  "c,Missing outcomes,8000,160,180,,,USD",
  "d,Healthy control,15000,450,180,30,900,USD",
  "e,Small sample,300,5,10,0,0,USD"
].join("\n");

test("creates bounded experiments from imported campaign rows, not invented outcomes", () => {
  const imported = parseCampaignPerformanceCsv(csv, "2026-12-05T10:00:00.000Z");
  const rows = imported.campaigns.map(item => item.campaignId === "c" ? { ...item, conversions: null, revenue: null, returnOnAdSpend: null, costPerAcquisition: null } : item);
  const plan = buildCampaignExperimentPlan(rows);
  assert.equal(plan.items.length, 5);
  assert.equal(plan.items.find(item => item.campaignId === "a")?.statusLabel, "Below CTR target");
  assert.equal(plan.items.find(item => item.campaignId === "b")?.statusLabel, "No reported conversions");
  assert.equal(plan.items.find(item => item.campaignId === "c")?.statusLabel, "Outcome data missing");
  assert.equal(plan.items.find(item => item.campaignId === "d")?.statusLabel, "At or above ROAS target");
  assert.equal(plan.items.find(item => item.campaignId === "e")?.statusLabel, "Insufficient sample");
  assert.equal(plan.providerSubmitted, false);
  assert.equal(plan.budgetChangeApproved, false);
  assert.equal(plan.publicationApproved, false);
});

test("supports operator-defined targets and minimum sample sizes", () => {
  const imported = parseCampaignPerformanceCsv(csv);
  const plan = buildCampaignExperimentPlan(imported.campaigns, {
    targetClickThroughRatePercent: 2.5,
    targetReturnOnAdSpend: 4,
    minimumImpressions: 5000,
    minimumClicks: 100
  });
  assert.equal(plan.thresholds.targetClickThroughRatePercent, 2.5);
  assert.equal(plan.items.find(item => item.campaignId === "a")?.statusLabel, "Below CTR target");
  assert.equal(plan.items.find(item => item.campaignId === "e")?.statusLabel, "Insufficient sample");
});

test("separates low click volume from low CTR and preserves the control", () => {
  const imported = parseCampaignPerformanceCsv([
    "Campaign,Impressions,Clicks,Spend,Conversions,Revenue",
    "Low volume,5000,8,20,1,50"
  ].join("\n"));
  const item = buildCampaignExperimentPlan(imported.campaigns).items[0];
  assert.equal(item.statusLabel, "Low click volume");
  assert.match(item.experiment, /placement, audience fit and delivery/i);
  assert.match(item.control, /Current approved creative/i);
});

test("does not treat ROAS as profit and prioritizes outcome tracking gaps", () => {
  const imported = parseCampaignPerformanceCsv([
    "Campaign,Impressions,Clicks,Spend,Conversions,Revenue",
    "Low return,10000,300,500,20,400"
  ].join("\n"));
  const item = buildCampaignExperimentPlan(imported.campaigns).items[0];
  assert.equal(item.statusLabel, "Below ROAS target");
  assert.match(item.caveat, /not profit/i);
});

test("rejects invalid thresholds and malformed metric rows", () => {
  assert.throws(() => buildCampaignExperimentPlan([], {
    ...DEFAULT_CAMPAIGN_EXPERIMENT_THRESHOLDS, targetClickThroughRatePercent: 0
  }), /target CTR/i);
  assert.throws(() => buildCampaignExperimentPlan([], {
    ...DEFAULT_CAMPAIGN_EXPERIMENT_THRESHOLDS, minimumClicks: 1.5
  }), /whole number/i);
  assert.throws(() => buildCampaignExperimentPlan([{
    campaignId: "x", campaignName: "bad", impressions: -1, clicks: 1, spend: 1,
    conversions: 1, revenue: 1, clickThroughRatePercent: 1, costPerAcquisition: 1, returnOnAdSpend: 1
  }]), /row 1 is invalid/i);
});

test("handles empty campaign-level breakdown without fabricating recommendations", () => {
  const plan = buildCampaignExperimentPlan([]);
  assert.deepEqual(plan.items, []);
  assert.equal(plan.source, "imported_campaign_performance");
});
