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
  assert.equal(result.contributionProfit, 150);
  assert.equal(result.netRoas, 2.5);
});

test("calculates net revenue and contribution economics after variable and fixed costs", () => {
  const result = estimateCampaignEconomics({
    budget: 100, cpm: 10, clickThroughRatePercent: 2,
    conversionRatePercent: 5, averageOrderValue: 25,
    costOfGoodsPercent: 30, fulfillmentCostPerOrder: 2,
    platformFeePercent: 3, refundRatePercent: 4,
    productionCost: 20, otherFixedCosts: 5
  });
  assert.equal(result.grossRevenue, 250);
  assert.equal(result.refunds, 10);
  assert.equal(result.netRevenue, 240);
  assert.equal(result.costOfGoods, 72);
  assert.equal(result.fulfillmentCosts, 20);
  assert.ok(Math.abs(result.platformFees - 7.2) < 1e-9);
  assert.ok(Math.abs(result.totalCosts - 224.2) < 1e-9);
  assert.ok(Math.abs(result.contributionProfit - 15.8) < 1e-9);
  assert.ok(Math.abs(result.contributionMarginPercent - (15.8 / 240 * 100)) < 1e-9);
  assert.equal(result.netRoas, 2.4);
  assert.ok(result.breakEvenConversionRatePercent > 0);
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
  assert.equal(noConversions.contributionMarginPercent, null);
});

test("rejects invalid, non-finite and out-of-range assumptions", () => {
  const base = { budget: 100, cpm: 10, clickThroughRatePercent: 2, conversionRatePercent: 5, averageOrderValue: 25 };
  assert.throws(() => estimateCampaignEconomics({ ...base, budget: 0 }), RangeError);
  assert.throws(() => estimateCampaignEconomics({ ...base, cpm: 0 }), RangeError);
  assert.throws(() => estimateCampaignEconomics({ ...base, clickThroughRatePercent: 101 }), RangeError);
  assert.throws(() => estimateCampaignEconomics({ ...base, conversionRatePercent: -1 }), RangeError);
  assert.throws(() => estimateCampaignEconomics({ ...base, averageOrderValue: Number.NaN }), TypeError);
  assert.throws(() => estimateCampaignEconomics({ ...base, refundRatePercent: 101 }), RangeError);
  assert.throws(() => estimateCampaignEconomics({ ...base, costOfGoodsPercent: -1 }), RangeError);
  assert.throws(() => estimateCampaignEconomics({ ...base, fulfillmentCostPerOrder: -1 }), RangeError);
  assert.throws(() => estimateCampaignEconomics({ ...base, productionCost: Number.POSITIVE_INFINITY }), TypeError);
});

test("break-even includes campaign production and variable costs", () => {
  const baseline = estimateCampaignEconomics({
    budget: 100, cpm: 10, clickThroughRatePercent: 2,
    conversionRatePercent: 5, averageOrderValue: 25
  });
  const loaded = estimateCampaignEconomics({
    budget: 100, cpm: 10, clickThroughRatePercent: 2,
    conversionRatePercent: 5, averageOrderValue: 25,
    costOfGoodsPercent: 50, fulfillmentCostPerOrder: 2,
    platformFeePercent: 5, productionCost: 50
  });
  assert.ok(loaded.breakEvenConversionRatePercent > baseline.breakEvenConversionRatePercent);
});
