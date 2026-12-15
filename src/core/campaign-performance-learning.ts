export type CampaignPerformanceLearningMetrics = {
  spend: number;
  impressions: number;
  clicks: number;
  conversions: number | null;
  revenue: number | null;
  clickThroughRatePercent: number;
  returnOnAdSpend: number | null;
  costPerAcquisition: number | null;
};
export type CampaignPerformanceLearningSnapshot = {
  revision: number;
  capturedAt: string;
  report: {
    importedAt: string;
    periodStart: string | null;
    periodEnd: string | null;
    totals: CampaignPerformanceLearningMetrics & { currency: string | null };
    campaigns: Array<CampaignPerformanceLearningMetrics & {
      campaignId: string | null;
      campaignName: string;
    }>;
  };
};
export type CampaignPerformanceDelta = {
  key: string;
  label: string;
  previous: number | null;
  current: number | null;
  absoluteChange: number | null;
  percentChange: number | null;
  direction: "up" | "down" | "unchanged" | "unavailable";
  interpretation: "positive" | "negative" | "neutral" | "contextual" | "unavailable";
};
export type CampaignPerformanceLearning = {
  status: "comparable" | "currency_mismatch" | "period_overlap" | "period_unavailable" | "no_prior_snapshot";
  currency: string | null;
  currentRevision: number | null;
  previousRevision: number | null;
  previousPeriod: { start: string | null; end: string | null };
  currentPeriod: { start: string | null; end: string | null };
  metrics: CampaignPerformanceDelta[];
  campaignChanges: Array<{
    campaignId: string | null;
    campaignName: string;
    previousName: string;
    matchedBy: "id" | "name";
    metrics: CampaignPerformanceDelta[];
  }>;
  observations: string[];
  caveat: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === "object" && !Array.isArray(value));
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const validDate = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(new Date(value + "T00:00:00.000Z").getTime()) &&
  new Date(value + "T00:00:00.000Z").toISOString().slice(0, 10) === value;
const normalizedName = (value: string) => value.trim().toLocaleLowerCase("en").replace(/\s+/g, " ");
const percentChange = (previous: number | null, current: number | null): number | null =>
  previous === null || current === null || previous === 0 ? null : (current - previous) / Math.abs(previous) * 100;

function delta(key: string, label: string, previous: number | null, current: number | null, favorable: "up" | "down" | "contextual"): CampaignPerformanceDelta {
  if (previous === null || current === null || !Number.isFinite(previous) || !Number.isFinite(current)) {
    return { key, label, previous, current, absoluteChange: null, percentChange: null, direction: "unavailable", interpretation: "unavailable" };
  }
  const change = current - previous;
  const direction = Math.abs(change) < 1e-9 ? "unchanged" : change > 0 ? "up" : "down";
  const interpretation = direction === "unchanged" ? "neutral" : favorable === "contextual" ? "contextual" : direction === favorable ? "positive" : "negative";
  return { key, label, previous, current, absoluteChange: change, percentChange: percentChange(previous, current), direction, interpretation };
}

function metrics(previous: CampaignPerformanceLearningMetrics, current: CampaignPerformanceLearningMetrics) {
  return [
    delta("spend", "Media spend", previous.spend, current.spend, "contextual"),
    delta("impressions", "Impressions", previous.impressions, current.impressions, "contextual"),
    delta("clicks", "Clicks", previous.clicks, current.clicks, "contextual"),
    delta("clickThroughRatePercent", "CTR", previous.clickThroughRatePercent, current.clickThroughRatePercent, "up"),
    delta("conversions", "Conversions", previous.conversions, current.conversions, "up"),
    delta("revenue", "Attributed revenue", previous.revenue, current.revenue, "up"),
    delta("returnOnAdSpend", "ROAS", previous.returnOnAdSpend, current.returnOnAdSpend, "up"),
    delta("costPerAcquisition", "CPA", previous.costPerAcquisition, current.costPerAcquisition, "down")
  ];
}

function snapshotValid(value: unknown): value is CampaignPerformanceLearningSnapshot {
  if (!isRecord(value) || !Number.isSafeInteger(value.revision) || !validDate(String(value.capturedAt || "").slice(0, 10)) ||
      !isRecord(value.report) || typeof value.report.importedAt !== "string" || !isRecord(value.report.totals) ||
      !Array.isArray(value.report.campaigns)) return false;
  const totals = value.report.totals;
  return finite(totals.spend) && finite(totals.impressions) && finite(totals.clicks) &&
    (totals.conversions === null || finite(totals.conversions)) &&
    (totals.revenue === null || finite(totals.revenue)) &&
    finite(totals.clickThroughRatePercent) &&
    (totals.returnOnAdSpend === null || finite(totals.returnOnAdSpend)) &&
    (totals.costPerAcquisition === null || finite(totals.costPerAcquisition)) &&
    (totals.currency === null || typeof totals.currency === "string") &&
    value.report.campaigns.every(item => isRecord(item) &&
      typeof item.campaignName === "string" &&
      (item.campaignId === null || typeof item.campaignId === "string") &&
      finite(item.spend) && finite(item.impressions) && finite(item.clicks) &&
      finite(item.clickThroughRatePercent) &&
      (item.conversions === null || finite(item.conversions)) &&
      (item.revenue === null || finite(item.revenue)) &&
      (item.returnOnAdSpend === null || finite(item.returnOnAdSpend)) &&
      (item.costPerAcquisition === null || finite(item.costPerAcquisition)));
}

function periodsOverlap(a: CampaignPerformanceLearningSnapshot["report"], b: CampaignPerformanceLearningSnapshot["report"]): boolean {
  if (!validDate(a.periodStart) || !validDate(a.periodEnd) || !validDate(b.periodStart) || !validDate(b.periodEnd)) return false;
  return a.periodStart <= b.periodEnd && b.periodStart <= a.periodEnd;
}

/** Compares platform-reported snapshots without inventing attribution or causal uplift. */
export function buildCampaignPerformanceLearning(
  current: CampaignPerformanceLearningSnapshot,
  history: CampaignPerformanceLearningSnapshot[] = []
): CampaignPerformanceLearning | null {
  if (!snapshotValid(current)) throw new TypeError("Current campaign performance snapshot is invalid.");
  if (!Array.isArray(history) || history.length > 500) throw new RangeError("Campaign performance history is limited to 500 snapshots.");
  const candidates = history.filter(snapshotValid)
    .filter(item => item.report.importedAt !== current.report.importedAt)
    .filter(item => new Date(item.capturedAt).getTime() <= new Date(current.capturedAt).getTime())
    .sort((a, b) => b.revision - a.revision || b.capturedAt.localeCompare(a.capturedAt));
  const previous = candidates[0];
  if (!previous) return null;
  const base = {
    currency: current.report.totals.currency,
    currentRevision: current.revision,
    previousRevision: previous.revision,
    previousPeriod: { start: previous.report.periodStart, end: previous.report.periodEnd },
    currentPeriod: { start: current.report.periodStart, end: current.report.periodEnd },
    metrics: [] as CampaignPerformanceDelta[],
    campaignChanges: [] as CampaignPerformanceLearning["campaignChanges"],
    observations: [] as string[],
    caveat: "These are platform-reported period comparisons, not causal lift or contribution profit. Attribution windows, audience mix, placements, spend levels and external factors may differ. Validate with a controlled test and full unit economics before scaling."
  };
  if (!current.report.totals.currency || !previous.report.totals.currency ||
      current.report.totals.currency.toUpperCase() !== previous.report.totals.currency.toUpperCase()) {
    return { ...base, status: "currency_mismatch" };
  }
  if (![previous.report.periodStart, previous.report.periodEnd, current.report.periodStart, current.report.periodEnd].every(validDate)) return { ...base, status: "period_unavailable" };
  if (periodsOverlap(previous.report, current.report)) return { ...base, status: "period_overlap" };
  const totals = metrics(previous.report.totals, current.report.totals);
  const byId = new Map(previous.report.campaigns.filter(item => typeof item.campaignId === "string" && item.campaignId.trim()).map(item => [item.campaignId!.trim(), item]));
  const byName = new Map(previous.report.campaigns.map(item => [normalizedName(item.campaignName), item]));
  const campaignChanges = current.report.campaigns.flatMap(item => {
    const prior = (item.campaignId ? byId.get(item.campaignId.trim()) : undefined) || byName.get(normalizedName(item.campaignName));
    if (!prior) return [];
    return [{
      campaignId: item.campaignId,
      campaignName: item.campaignName,
      previousName: prior.campaignName,
      matchedBy: item.campaignId && prior.campaignId === item.campaignId ? "id" as const : "name" as const,
      metrics: metrics(prior, item)
    }];
  });
  const ctr = totals.find(item => item.key === "clickThroughRatePercent")!;
  const roas = totals.find(item => item.key === "returnOnAdSpend")!;
  const cpa = totals.find(item => item.key === "costPerAcquisition")!;
  if (ctr.interpretation === "positive") base.observations.push("Reported click-through rate improved; verify that the additional clicks are qualified and consistent with the campaign objective.");
  if (ctr.interpretation === "negative") base.observations.push("Reported click-through rate declined; review the opening creative, placement and audience fit before changing budgets.");
  if (roas.interpretation === "positive") base.observations.push("Reported ROAS increased; confirm conversion quality, attribution settings and non-media costs before treating this as a profit improvement.");
  if (roas.interpretation === "negative") base.observations.push("Reported ROAS declined; inspect conversion volume, attribution windows and campaign mix before drawing conclusions.");
  if (cpa.interpretation === "positive") base.observations.push("Reported CPA decreased; confirm conversion quality and the consistency of the conversion definition.");
  if (cpa.interpretation === "negative") base.observations.push("Reported CPA increased; investigate audience saturation, creative fatigue and placement changes.");
  if (!base.observations.length) base.observations.push("No directional change in the available CTR, ROAS or CPA metrics was detected. Review campaign-level differences and sample size before deciding the next test.");
  return { ...base, status: "comparable", metrics: totals, campaignChanges, observations: base.observations };
}
