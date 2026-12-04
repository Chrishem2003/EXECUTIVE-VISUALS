export type CampaignEconomicsInput = {
  budget: number;
  cpm: number;
  clickThroughRatePercent: number;
  conversionRatePercent: number;
  averageOrderValue: number;
};

export type CampaignEconomicsEstimate = {
  impressions: number;
  clicks: number;
  conversions: number;
  grossRevenue: number;
  grossRoas: number;
  costPerAcquisition: number | null;
  breakEvenConversionRatePercent: number | null;
};

/**
 * Scenario calculator only. It estimates gross revenue from user-entered
 * assumptions; it is not a forecast, profit calculation, attribution model,
 * or guarantee of campaign performance.
 */
export function estimateCampaignEconomics(input: CampaignEconomicsInput): CampaignEconomicsEstimate {
  const values = [input?.budget, input?.cpm, input?.clickThroughRatePercent,
    input?.conversionRatePercent, input?.averageOrderValue];
  if (!values.every(value => typeof value === "number" && Number.isFinite(value))) {
    throw new TypeError("Enter finite numeric assumptions for every campaign input.");
  }
  if (input.budget <= 0 || input.budget > 1_000_000_000) {
    throw new RangeError("Campaign budget must be greater than zero and no more than 1,000,000,000.");
  }
  if (input.cpm <= 0 || input.cpm > 1_000_000) {
    throw new RangeError("CPM must be greater than zero and no more than 1,000,000.");
  }
  for (const [label, value] of [
    ["Click-through rate", input.clickThroughRatePercent],
    ["Conversion rate", input.conversionRatePercent]
  ] as const) {
    if (value < 0 || value > 100) throw new RangeError(label + " must be between 0 and 100 percent.");
  }
  if (input.averageOrderValue < 0 || input.averageOrderValue > 1_000_000_000) {
    throw new RangeError("Average order value must be between zero and 1,000,000,000.");
  }

  const impressions = input.budget / input.cpm * 1000;
  const clicks = impressions * input.clickThroughRatePercent / 100;
  const conversions = clicks * input.conversionRatePercent / 100;
  const grossRevenue = conversions * input.averageOrderValue;
  return {
    impressions,
    clicks,
    conversions,
    grossRevenue,
    grossRoas: grossRevenue / input.budget,
    costPerAcquisition: conversions > 0 ? input.budget / conversions : null,
    breakEvenConversionRatePercent: clicks > 0 && input.averageOrderValue > 0
      ? input.budget / (clicks * input.averageOrderValue) * 100
      : null
  };
}
