import test from "node:test";
import assert from "node:assert/strict";
import { buildCampaignSensitivityScenarios } from "../../src/core/campaign-sensitivity.ts";

const baseInput = {
  budget: 500,
  cpm: 10,
  clickThroughRatePercent: 2,
  conversionRatePercent: 3,
  averageOrderValue: 80,
  costOfGoodsPercent: 35,
  fulfillmentCostPerOrder: 4,
  platformFeePercent: 3,
  refundRatePercent: 2,
  productionCost: 75,
  otherFixedCosts: 20
};

test("returns conservative, base and upside scenarios in stable order", () => {
  const scenarios = buildCampaignSensitivityScenarios(baseInput);
  assert.deepEqual(scenarios.map(item => item.id), ["conservative", "base", "upside"]);
  assert.equal(scenarios[1].economics.grossRevenue, 2400);
  assert.equal(scenarios[1].economics.totalCosts, 500 + 75 + 20
    + scenarios[1].economics.costOfGoods
    + scenarios[1].economics.fulfillmentCosts
    + scenarios[1].economics.platformFees);
});

test("holds budget and operating assumptions constant while varying response rates", () => {
  const scenarios = buildCampaignSensitivityScenarios(baseInput);
  assert.equal(scenarios[0].economics.mediaSpend, baseInput.budget);
  assert.equal(scenarios[2].economics.mediaSpend, baseInput.budget);
  assert.equal(scenarios[0].clickThroughRatePercent, 1.6);
  assert.equal(scenarios[0].conversionRatePercent, 2.25);
  assert.equal(scenarios[2].clickThroughRatePercent, 2.4);
  assert.equal(scenarios[2].conversionRatePercent, 3.75);
  assert.ok(scenarios[0].economics.contributionProfit < scenarios[1].economics.contributionProfit);
  assert.ok(scenarios[1].economics.contributionProfit < scenarios[2].economics.contributionProfit);
});

test("caps derived response-rate assumptions at 100 percent", () => {
  const scenarios = buildCampaignSensitivityScenarios({
    ...baseInput,
    clickThroughRatePercent: 95,
    conversionRatePercent: 90
  });
  assert.equal(scenarios[2].clickThroughRatePercent, 100);
  assert.equal(scenarios[2].conversionRatePercent, 100);
});

test("rejects invalid base assumptions instead of hiding input errors", () => {
  assert.throws(() => buildCampaignSensitivityScenarios({ ...baseInput, budget: 0 }), /budget/i);
});
