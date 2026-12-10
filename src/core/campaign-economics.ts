export type CampaignEconomicsInput = {
  budget: number;
  cpm: number;
  clickThroughRatePercent: number;
  conversionRatePercent: number;
  averageOrderValue: number;
  /** Share of net-of-refund revenue consumed by product cost. Defaults to 0. */
  costOfGoodsPercent?: number;
  /** Fulfilment / variable service cost per converted order. Defaults to 0. */
  fulfillmentCostPerOrder?: number;
  /** Payment and marketplace fees as a share of net-of-refund revenue. Defaults to 0. */
  platformFeePercent?: number;
  /** Expected refunded share of gross sales. Defaults to 0. */
  refundRatePercent?: number;
  /** Fixed creative / production cost for this campaign. Defaults to 0. */
  productionCost?: number;
  /** Other fixed campaign costs, excluding media budget and production cost. Defaults to 0. */
  otherFixedCosts?: number;
};

export type CampaignEconomicsEstimate = {
  impressions: number;
  clicks: number;
  conversions: number;
  grossRevenue: number;
  grossRoas: number;
  costPerAcquisition: number | null;
  breakEvenConversionRatePercent: number | null;
  refunds: number;
  netRevenue: number;
  costOfGoods: number;
  fulfillmentCosts: number;
  platformFees: number;
  mediaSpend: number;
  productionCost: number;
  otherFixedCosts: number;
  totalCosts: number;
  contributionProfit: number;
  contributionMarginPercent: number | null;
  netRoas: number;
};

/**
 * Assumption-driven campaign scenario calculator.
 * It is not an attribution model, financial forecast, tax calculation,
 * or guarantee of campaign performance. All optional cost inputs default to zero
 * so older callers retain their previous gross-revenue results.
 */
export function estimateCampaignEconomics(input: CampaignEconomicsInput): CampaignEconomicsEstimate {
  const optional = {
    costOfGoodsPercent: input?.costOfGoodsPercent ?? 0,
    fulfillmentCostPerOrder: input?.fulfillmentCostPerOrder ?? 0,
    platformFeePercent: input?.platformFeePercent ?? 0,
    refundRatePercent: input?.refundRatePercent ?? 0,
    productionCost: input?.productionCost ?? 0,
    otherFixedCosts: input?.otherFixedCosts ?? 0
  };
  const values = [
    input?.budget, input?.cpm, input?.clickThroughRatePercent,
    input?.conversionRatePercent, input?.averageOrderValue,
    ...Object.values(optional)
  ];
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
    ["Conversion rate", input.conversionRatePercent],
    ["Cost of goods", optional.costOfGoodsPercent],
    ["Platform fee", optional.platformFeePercent],
    ["Refund rate", optional.refundRatePercent]
  ] as const) {
    if (value < 0 || value > 100) throw new RangeError(label + " must be between 0 and 100 percent.");
  }
  if (input.averageOrderValue < 0 || input.averageOrderValue > 1_000_000_000) {
    throw new RangeError("Average order value must be between zero and 1,000,000,000.");
  }
  for (const [label, value] of [
    ["Fulfilment cost per order", optional.fulfillmentCostPerOrder],
    ["Production cost", optional.productionCost],
    ["Other fixed costs", optional.otherFixedCosts]
  ] as const) {
    if (value < 0 || value > 1_000_000_000) throw new RangeError(label + " must be between zero and 1,000,000,000.");
  }

  const impressions = input.budget / input.cpm * 1000;
  const clicks = impressions * input.clickThroughRatePercent / 100;
  const conversions = clicks * input.conversionRatePercent / 100;
  const grossRevenue = conversions * input.averageOrderValue;
  const refunds = grossRevenue * optional.refundRatePercent / 100;
  const netRevenue = grossRevenue - refunds;
  const costOfGoods = netRevenue * optional.costOfGoodsPercent / 100;
  const fulfillmentCosts = conversions * optional.fulfillmentCostPerOrder;
  const platformFees = netRevenue * optional.platformFeePercent / 100;
  const mediaSpend = input.budget;
  const productionCost = optional.productionCost;
  const otherFixedCosts = optional.otherFixedCosts;
  const totalCosts = mediaSpend + productionCost + otherFixedCosts + costOfGoods + fulfillmentCosts + platformFees;
  const contributionProfit = netRevenue - totalCosts;
  const contributionMarginPercent = netRevenue > 0 ? contributionProfit / netRevenue * 100 : null;
  const contributionPerOrder = input.averageOrderValue * (1 - optional.refundRatePercent / 100)
    * (1 - optional.costOfGoodsPercent / 100 - optional.platformFeePercent / 100)
    - optional.fulfillmentCostPerOrder;
  const fixedCampaignCosts = mediaSpend + productionCost + otherFixedCosts;

  return {
    impressions, clicks, conversions, grossRevenue,
    grossRoas: grossRevenue / input.budget,
    costPerAcquisition: conversions > 0 ? input.budget / conversions : null,
    breakEvenConversionRatePercent: clicks > 0 && contributionPerOrder > 0
      ? fixedCampaignCosts / (clicks * contributionPerOrder) * 100
      : null,
    refunds, netRevenue, costOfGoods, fulfillmentCosts, platformFees,
    mediaSpend, productionCost, otherFixedCosts, totalCosts,
    contributionProfit, contributionMarginPercent,
    netRoas: netRevenue / input.budget
  };
}
