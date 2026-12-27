import test from "node:test";
import assert from "node:assert/strict";
import { parseCampaignPerformanceCsv } from "../../src/core/campaign-performance-import.ts";

test("aggregates Meta-style campaign exports and derives actual ratios", () => {
  const result = parseCampaignPerformanceCsv(
    'Campaign,Impressions,Link Clicks,Amount Spent,Website Purchases,Purchase Conversion Value,Currency\n' +
    'Spring,10000,250,125.50,12,900,USD\n' +
    'Summer,5000,100,74.50,4,300,USD\n',
    "2026-12-05T00:00:00.000Z"
  );
  assert.equal(result.totals.rows, 2);
  assert.equal(result.totals.impressions, 15000);
  assert.equal(result.totals.clicks, 350);
  assert.equal(result.totals.spend, 200);
  assert.equal(result.totals.conversions, 16);
  assert.equal(result.totals.revenue, 1200);
  assert.equal(result.totals.currency, "USD");
  assert.equal(result.totals.clickThroughRatePercent, 350 / 15000 * 100);
  assert.equal(result.totals.costPerAcquisition, 12.5);
  assert.equal(result.totals.returnOnAdSpend, 6);
  assert.equal(result.totals.revenueAfterMediaSpend, 1000);
  assert.deepEqual(result.campaigns.map(item => item.campaignName), ["Spring", "Summer"]);
  assert.equal(result.campaigns[0].returnOnAdSpend, 900 / 125.5);
});

test("groups campaign rows by stable ID and exposes ISO report coverage", () => {
  const result = parseCampaignPerformanceCsv(
    "Campaign ID,Campaign Name,Date Start,Date Stop,Impressions,Clicks,Spend,Conversions,Revenue,Currency\n" +
    "c1,Spring,2026-11-01,2026-11-07,100,10,20,2,100,USD\n" +
    "c1,Spring,2026-11-08,2026-11-14,200,20,30,3,150,USD\n" +
    "c2,Autumn,2026-11-01,2026-11-14,300,30,40,4,200,USD\n"
  );
  assert.equal(result.campaigns.length, 2);
  assert.equal(result.campaigns[0].campaignId, "c1");
  assert.equal(result.campaigns[0].spend, 50);
  assert.equal(result.campaigns[0].rows, 2);
  assert.equal(result.campaigns[0].conversions, 5);
  assert.equal(result.campaigns[1].campaignId, "c2");
  assert.equal(result.campaigns[1].spend, 40);
  assert.equal(result.periodStart, "2026-11-01");
  assert.equal(result.periodEnd, "2026-11-14");
});

test("supports quoted commas, escaped quotes, BOM and CRLF", () => {
  const csv = '\uFEFFCampaign,Impressions,Clicks,Spend,Conversions,Revenue,Currency\r\n' +
    '"Spring, launch",1,1,"1,250.50",1,"2,500.00",USD\r\n';
  const result = parseCampaignPerformanceCsv(csv);
  assert.equal(result.totals.spend, 1250.5);
  assert.equal(result.totals.revenue, 2500);
});

test("allows partial outcome metrics and clearly marks unavailable ratios", () => {
  const result = parseCampaignPerformanceCsv("Impressions,Clicks,Spend,Conversions\n100,10,20,0\n");
  assert.equal(result.totals.returnOnAdSpend, null);
  assert.equal(result.totals.costPerAcquisition, null);
  assert.equal(result.totals.revenue, null);
  assert.equal(result.campaigns.length, 0);
  assert.ok(result.warnings.some(item => item.includes("No revenue column")));
  assert.ok(result.warnings.some(item => item.includes("No campaign name or ID")));
});

test("rejects missing required metrics, malformed CSV, negative values and invalid dates", () => {
  assert.throws(() => parseCampaignPerformanceCsv("Impressions,Spend\n10,2\n"), /clicks/i);
  assert.throws(() => parseCampaignPerformanceCsv('Impressions,Clicks,Spend,Revenue\n10,2,-3,4\n'), /spend/i);
  assert.throws(() => parseCampaignPerformanceCsv('Impressions,Clicks,Spend,Revenue\n"10,2,3,4\n'), /quoted/i);
  assert.throws(() => parseCampaignPerformanceCsv("Date,Impressions,Clicks,Spend,Revenue\n2026-02-30,10,2,3,4\n"), /real YYYY-MM-DD/i);
});

test("rejects mixed currencies and excessive imports", () => {
  assert.throws(() => parseCampaignPerformanceCsv(
    "Impressions,Clicks,Spend,Revenue,Currency\n10,2,3,4,USD\n10,2,3,4,UGX\n"
  ), /multiple currencies/i);
  assert.throws(() => parseCampaignPerformanceCsv("x".repeat(5_000_001)), /5 MB/i);
});

test("rejects campaign rows whose start date is later than their end date", () => {
  const csv = "Campaign,Date Start,Date Stop,Impressions,Clicks,Spend,Conversions\\n" +
    "Spring,2026-11-08,2026-11-07,100,10,20,2\\n";
  assert.throws(() => parseCampaignPerformanceCsv(csv), /Start date must not be later than end date on CSV row 2/);
});

