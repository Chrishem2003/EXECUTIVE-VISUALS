import test from "node:test";
import assert from "node:assert/strict";
import { estimateCampaignEconomics } from "../../src/core/campaign-economics.ts";

test("estimates impressions, clicks, conversions, gross revenue and ROAS from explicit assumptions", () => {
  const result = estimateCampaignEconomics({
    budget: 100, cpm: 10, clickThroughRatePercent: 2,
    conversionRatePercent: 5, averageOrderValue: 25
  });
  assert.equal(result.impressions, 10000);
  assert.equal(result.clicks, 200);
  assert.equal(result.conversions, 10);
  assert.equal(result.grossRevenue, 250);
  assert.equal(result.grossRoas, 2.5);
  assert.equal(result.costPerAcquisition, 10);
  assert.equal(result.breakEvenConversionRatePercent, 2);
});

test("zero click or conversion assumptions remain finite and avoid divide-by-zero output", () => {
  const noClicks = estimateCampaignEconomics({
    budget: 100, cpm: 10, clickThroughRatePercent: 0,
    conversionRatePercent: 5, averageOrderValue: 25
  });
  assert.equal(noClicks.clicks, 0);
  assert.equal(noClicks.conversions, 0);
  assert.equal(noClicks.costPerAcquisition, null);
  assert.equal(noClicks.breakEvenConversionRatePercent, null);
  const noConversions = estimateCampaignEconomics({
    budget: 100, cpm: 10, clickThroughRatePercent: 2,
    conversionRatePercent: 0, averageOrderValue: 25
  });
  assert.equal(noConversions.grossRevenue, 0);
  assert.equal(noConversions.costPerAcquisition, null);
});

test("rejects invalid, non-finite and out-of-range assumptions", () => {
  const base = { budget: 100, cpm: 10, clickThroughRatePercent: 2, conversionRatePercent: 5, averageOrderValue: 25 };
  assert.throws(() => estimateCampaignEconomics({ ...base, budget: 0 }), RangeError);
  assert.throws(() => estimateCampaignEconomics({ ...base, cpm: 0 }), RangeError);
  assert.throws(() => estimateCampaignEconomics({ ...base, clickThroughRatePercent: 101 }), RangeError);
  assert.throws(() => estimateCampaignEconomics({ ...base, conversionRatePercent: -1 }), RangeError);
  assert.throws(() => estimateCampaignEconomics({ ...base, averageOrderValue: Number.NaN }), TypeError);
});
