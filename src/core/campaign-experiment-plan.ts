export type CampaignExperimentThresholds = {
  targetClickThroughRatePercent: number;
  targetReturnOnAdSpend: number;
  minimumImpressions: number;
  minimumClicks: number;
};
export type CampaignExperimentPriority = "high" | "medium" | "low";
export type CampaignExperiment = {
  campaignId: string | null;
  campaignName: string;
  priority: CampaignExperimentPriority;
  priorityLabel: string;
  statusLabel: string;
  primaryMetricLabel: string;
  observation: string;
  experiment: string;
  control: string;
  variant: string;
  readout: string;
  caveat: string;
};
export type CampaignExperimentPlan = {
  schemaVersion: 1;
  items: CampaignExperiment[];
  thresholds: CampaignExperimentThresholds;
  source: "imported_campaign_performance";
  planningOnly: true;
  budgetChangeApproved: false;
  providerSubmitted: false;
  publicationApproved: false;
};
export const DEFAULT_CAMPAIGN_EXPERIMENT_THRESHOLDS: CampaignExperimentThresholds = Object.freeze({
  targetClickThroughRatePercent: 1,
  targetReturnOnAdSpend: 2,
  minimumImpressions: 1000,
  minimumClicks: 30
});
type CampaignMetric = {
  campaignId: string | null;
  campaignName: string;
  impressions: number;
  clicks: number;
  spend: number;
  conversions: number | null;
  revenue: number | null;
  clickThroughRatePercent: number;
  costPerAcquisition: number | null;
  returnOnAdSpend: number | null;
};
const validNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
function validateThresholds(value: CampaignExperimentThresholds): CampaignExperimentThresholds {
  if (!value || typeof value !== "object") throw new TypeError("Experiment thresholds are required.");
  const { targetClickThroughRatePercent, targetReturnOnAdSpend, minimumImpressions, minimumClicks } = value;
  if (!Number.isFinite(targetClickThroughRatePercent) || targetClickThroughRatePercent <= 0 || targetClickThroughRatePercent > 100) {
    throw new RangeError("Target CTR must be greater than 0 and no more than 100 percent.");
  }
  if (!Number.isFinite(targetReturnOnAdSpend) || targetReturnOnAdSpend <= 0 || targetReturnOnAdSpend > 1000) {
    throw new RangeError("Target ROAS must be greater than 0 and no more than 1,000×.");
  }
  for (const [label, amount] of [["Minimum impressions", minimumImpressions], ["Minimum clicks", minimumClicks]] as const) {
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > 1_000_000_000) {
      throw new RangeError(label + " must be a whole number from 1 to 1,000,000,000.");
    }
  }
  return { targetClickThroughRatePercent, targetReturnOnAdSpend, minimumImpressions, minimumClicks };
}
function metric(value: number | null, digits = 2): string {
  return value === null ? "not reported" : new Intl.NumberFormat("en", { maximumFractionDigits: digits }).format(value);
}
/**
 * Converts imported, platform-reported campaign metrics into bounded test hypotheses.
 * It does not infer causation, predict uplift, change budgets or submit provider work.
 */
export function buildCampaignExperimentPlan(
  campaigns: CampaignMetric[],
  thresholds: CampaignExperimentThresholds = DEFAULT_CAMPAIGN_EXPERIMENT_THRESHOLDS
): CampaignExperimentPlan {
  const checked = validateThresholds(thresholds);
  if (!Array.isArray(campaigns)) throw new TypeError("Campaign performance rows must be an array.");
  if (campaigns.length > 10_000) throw new RangeError("Campaign experiment plans are limited to 10,000 rows.");
  const items = campaigns.map((campaign, index): CampaignExperiment => {
    if (!campaign || typeof campaign !== "object" ||
        typeof campaign.campaignName !== "string" ||
        (campaign.campaignId !== null && typeof campaign.campaignId !== "string") ||
        !validNumber(campaign.impressions) || !validNumber(campaign.clicks) ||
        !validNumber(campaign.spend) || !validNumber(campaign.clickThroughRatePercent) ||
        (campaign.conversions !== null && !validNumber(campaign.conversions)) ||
        (campaign.revenue !== null && !validNumber(campaign.revenue)) ||
        (campaign.returnOnAdSpend !== null && !validNumber(campaign.returnOnAdSpend)) ||
        (campaign.costPerAcquisition !== null && !validNumber(campaign.costPerAcquisition))) {
      throw new TypeError("Campaign performance row " + (index + 1) + " is invalid.");
    }
    const name = campaign.campaignName.trim() || "Campaign " + (index + 1);
    const observation = "Reported " + metric(campaign.impressions, 0) + " impressions, " +
      metric(campaign.clicks, 0) + " clicks, " + metric(campaign.clickThroughRatePercent) +
      "% CTR, " + metric(campaign.conversions, 0) + " conversions and " +
      (campaign.returnOnAdSpend === null ? "no reported ROAS" : metric(campaign.returnOnAdSpend) + "× ROAS") + ".";
    const base: CampaignExperiment = {
      campaignId: campaign.campaignId,
      campaignName: name,
      priority: "low",
      priorityLabel: "Gather evidence",
      statusLabel: "Insufficient sample",
      primaryMetricLabel: "Sample quality",
      observation,
      experiment: "Keep the current creative unchanged while collecting a comparable reporting window. Do not call a creative winner from this sample.",
      control: "Current approved creative and audience.",
      variant: "No new variant until the minimum sample is reached.",
      readout: "Reach at least " + checked.minimumImpressions + " impressions and " + checked.minimumClicks + " clicks; then compare against the same attribution window.",
      caveat: "Small samples are noisy. This is a measurement hold, not a negative performance verdict."
    };
    if (campaign.impressions < checked.minimumImpressions) return base;
    if (campaign.clicks < checked.minimumClicks) {
      return {
        ...base,
        statusLabel: "Low click volume",
        primaryMetricLabel: "CTR / delivery",
        experiment: "Check placement, audience fit and delivery first. Once click volume is adequate, test one alternative opening hook or first frame.",
        variant: "Prepare one hook/first-frame alternative; do not replace the control yet.",
        readout: "Compare CTR after reaching " + checked.minimumClicks + " clicks, with impressions and placement mix held comparable.",
        caveat: "Low click volume alone does not establish that the creative caused weak delivery."
      };
    }
    if (campaign.clickThroughRatePercent < checked.targetClickThroughRatePercent) {
      return {
        ...base,
        priority: "high",
        priorityLabel: "Creative attention test",
        statusLabel: "Below CTR target",
        primaryMetricLabel: "CTR",
        experiment: "Test a new first 2-second hook and opening frame while keeping the offer, audience, placement and landing page unchanged.",
        control: "Current hook and opening frame.",
        variant: "One alternative hook plus a distinct opening frame; keep the rest of the edit constant.",
        readout: "Primary: CTR. Guardrails: CPM, frequency and qualified clicks. Compare at similar delivery and attribution windows.",
        caveat: "CTR is a diagnostic signal, not proof of sales quality. Do not optimize clicks at the expense of qualified outcomes."
      };
    }
    if (campaign.conversions === null || campaign.revenue === null) {
      return {
        ...base,
        priority: "medium",
        priorityLabel: "Measurement gap",
        statusLabel: "Outcome data missing",
        primaryMetricLabel: "Conversion tracking",
        experiment: "Keep the creative control and complete conversion/revenue reporting before changing the message. Verify pixel or event coverage and attribution settings.",
        control: "Current approved creative.",
        variant: "No new creative variant until outcome data is reliable.",
        readout: "Confirm conversions and revenue are present for the same reporting period and currency.",
        caveat: "Without outcome data, clicks cannot establish commercial performance."
      };
    }
    if (campaign.conversions < 1) {
      return {
        ...base,
        priority: "high",
        priorityLabel: "Conversion journey review",
        statusLabel: "No reported conversions",
        primaryMetricLabel: "Post-click outcome",
        experiment: "Audit the landing-page promise match, mobile experience, price/offer clarity and checkout friction before attributing the issue to the video.",
        control: "Current ad and landing-page journey.",
        variant: "Test one landing-page or offer clarification separately from any creative change.",
        readout: "Primary: verified conversion rate. Guardrails: qualified clicks, checkout starts and refund rate.",
        caveat: "No conversions in the imported report may reflect attribution or tracking gaps; verify instrumentation before changing spend."
      };
    }
    if (campaign.returnOnAdSpend !== null && campaign.returnOnAdSpend < checked.targetReturnOnAdSpend) {
      return {
        ...base,
        priority: "high",
        priorityLabel: "Commercial efficiency review",
        statusLabel: "Below ROAS target",
        primaryMetricLabel: "ROAS",
        experiment: "Run a controlled proof/offer test: show a verifiable product demonstration or clarify the offer while keeping audience and placement comparable.",
        control: "Current proof sequence and offer framing.",
        variant: "One alternative proof-led opening or clearer offer explanation.",
        readout: "Primary: ROAS. Guardrails: CPA, conversion rate, refund rate and contribution margin.",
        caveat: "ROAS is attributed revenue divided by ad spend, not profit. Review product and fulfilment costs before any scale decision."
      };
    }
    return {
      ...base,
      priority: "medium",
      priorityLabel: "Protect the baseline",
      statusLabel: "At or above ROAS target",
      primaryMetricLabel: "ROAS",
      experiment: "Preserve this version as the control. If you test a new creative, change only one major element and compare it against the control.",
      control: "Current winning creative, retained unchanged.",
      variant: "One single-variable challenger: hook, proof sequence or CTA—not all three at once.",
      readout: "Compare ROAS and CPA with the same attribution window; verify contribution margin before increasing budget.",
      caveat: "An above-target ROAS is not a guarantee of profit or future performance. Validate the result across a comparable period."
    };
  });
  return {
    schemaVersion: 1,
    items,
    thresholds: checked,
    source: "imported_campaign_performance",
    planningOnly: true,
    budgetChangeApproved: false,
    providerSubmitted: false,
    publicationApproved: false
  };
}
