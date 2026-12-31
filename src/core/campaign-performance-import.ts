export type CampaignPerformanceTotals = {
  rows: number;
  impressions: number;
  clicks: number;
  spend: number;
  conversions: number | null;
  revenue: number | null;
  currency: string | null;
  clickThroughRatePercent: number;
  costPerClick: number | null;
  costPerThousandImpressions: number | null;
  costPerAcquisition: number | null;
  returnOnAdSpend: number | null;
  revenueAfterMediaSpend: number | null;
  conversionRatePercent: number | null;
};

export type CampaignPerformanceBreakdown = {
  campaignId: string | null;
  campaignName: string;
  rows: number;
  impressions: number;
  clicks: number;
  spend: number;
  conversions: number | null;
  revenue: number | null;
  clickThroughRatePercent: number;
  costPerClick: number | null;
  costPerAcquisition: number | null;
  returnOnAdSpend: number | null;
};

export type CreativePerformanceBreakdown = {
  creativeId: string | null;
  creativeName: string;
  campaignId: string | null;
  campaignName: string | null;
  currency: string | null;
  rows: number;
  impressions: number;
  reach: number | null;
  frequency: number | null;
  clicks: number;
  spend: number;
  conversions: number | null;
  revenue: number | null;
  videoViews: number | null;
  videoViews3Seconds: number | null;
  videoViews25Percent: number | null;
  videoViews50Percent: number | null;
  videoViews75Percent: number | null;
  videoViews95Percent: number | null;
  videoViews100Percent: number | null;
  averageWatchTimeSeconds: number | null;
  clickThroughRatePercent: number;
  costPerAcquisition: number | null;
  returnOnAdSpend: number | null;
};

export type CampaignPerformanceImport = {
  source: "csv";
  importedAt: string;
  periodStart: string | null;
  periodEnd: string | null;
  totals: CampaignPerformanceTotals;
  campaigns: CampaignPerformanceBreakdown[];
  creatives: CreativePerformanceBreakdown[];
  warnings: string[];
};

const MAX_ROWS = 10_000;
const MAX_CSV_LENGTH = 5_000_000;

const ALIASES: Record<string, string[]> = {
  impressions: ["impressions", "total impressions", "served impressions"],
  clicks: ["clicks", "link clicks", "outbound clicks", "all clicks"],
  spend: ["spend", "amount spent", "cost", "total spend", "ad spend"],
  conversions: ["conversions", "purchases", "website purchases", "results count"],
  revenue: ["revenue", "purchase conversion value", "conversion value", "purchase value", "website purchase conversion value"],
  currency: ["currency", "spend currency", "account currency"],
  campaignId: ["campaign id", "campaign identifier"],
  campaignName: ["campaign", "campaign name", "campaign title"],
  dateStart: ["date start", "start date", "date", "day"],
  dateStop: ["date stop", "end date", "report end date"],
  creativeId: ["ad id", "creative id", "ad identifier", "creative identifier"],
  creativeName: ["ad name", "creative name", "ad title", "creative title"],
  reach: ["reach", "unique reach"],
  videoViews: ["video views", "video plays", "plays"],
  videoViews3Seconds: ["3 second video plays", "3-second video plays", "3s video plays", "3 second views"],
  videoViews25Percent: ["video plays at 25%", "video views at 25%", "25% video plays", "25 percent video views"],
  videoViews50Percent: ["video plays at 50%", "video views at 50%", "50% video plays", "50 percent video views"],
  videoViews75Percent: ["video plays at 75%", "video views at 75%", "75% video plays", "75 percent video views"],
  videoViews95Percent: ["video plays at 95%", "video views at 95%", "95% video plays", "95 percent video views"],
  videoViews100Percent: ["video plays at 100%", "video views at 100%", "100% video plays", "video completions"],
  averageWatchTimeSeconds: ["average video play time", "average watch time", "average watch time seconds", "avg watch time"]
};

function fail(message: string): Error {
  return Object.assign(new Error(message), { code: "CAMPAIGN_PERFORMANCE_IMPORT_INVALID" });
}

function parseCsvRows(source: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const input = source.charCodeAt(0) === 0xfeff ? source.slice(1) : source;

  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    if (quoted) {
      if (char === '"' && input[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"' && field.length === 0) {
      quoted = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && input[index + 1] === "\n") index += 1;
      row.push(field);
      field = "";
      if (row.some(value => value.trim() !== "")) rows.push(row);
      row = [];
    } else {
      field += char;
    }
  }
  if (quoted) throw fail("The CSV contains an unterminated quoted field.");
  row.push(field);
  if (row.some(value => value.trim() !== "")) rows.push(row);
  return rows;
}

function normalizeHeader(value: string): string {
  return value.trim().toLowerCase().replace(/[\uFEFF]/g, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ");
}

function parseMetric(value: string, label: string, rowNumber: number): number {
  const cleaned = value.trim().replace(/[,$£€₦₱₹]/g, "").replace(/\s/g, "");
  if (!cleaned) return 0;
  const number = Number(cleaned);
  if (!Number.isFinite(number) || number < 0) {
    throw fail("Invalid " + label + " value on CSV row " + rowNumber + ".");
  }
  return number;
}

function parseDate(value: string, label: string, rowNumber: number): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    throw fail("Invalid " + label + " on CSV row " + rowNumber + ". Use YYYY-MM-DD.");
  }
  const parsed = new Date(trimmed + "T00:00:00.000Z");
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== trimmed) {
    throw fail("Invalid " + label + " on CSV row " + rowNumber + ". Use a real YYYY-MM-DD date.");
  }
  return trimmed;
}

type MutableCampaign = {
  campaignId: string | null;
  campaignName: string;
  rows: number;
  impressions: number;
  clicks: number;
  spend: number;
  conversions: number;
  revenue: number;
};
type MutableCreative = {
  creativeId: string | null;
  creativeName: string;
  campaignId: string | null;
  campaignName: string | null;
  currency: string | null;
  rows: number;
  impressions: number;
  reach: number;
  hasReach: boolean;
  clicks: number;
  spend: number;
  conversions: number;
  revenue: number;
  videoViews: number;
  videoViews3Seconds: number;
  videoViews25Percent: number;
  videoViews50Percent: number;
  videoViews75Percent: number;
  videoViews95Percent: number;
  videoViews100Percent: number;
  watchTimeWeightedTotal: number;
  watchTimeWeight: number;
  hasVideoViews: boolean;
  hasVideoViews3Seconds: boolean;
  hasVideoViews25Percent: boolean;
  hasVideoViews50Percent: boolean;
  hasVideoViews75Percent: boolean;
  hasVideoViews95Percent: boolean;
  hasVideoViews100Percent: boolean;
  hasWatchTime: boolean;
};

function ratios(value: { impressions: number; clicks: number; spend: number; conversions: number; revenue: number }, hasConversions: boolean, hasRevenue: boolean) {
  const safe = (number: number) => Number.isFinite(number) ? number : null;
  return {
    clickThroughRatePercent: value.impressions > 0 ? value.clicks / value.impressions * 100 : 0,
    costPerClick: value.clicks > 0 ? safe(value.spend / value.clicks) : null,
    costPerAcquisition: hasConversions && value.conversions > 0 ? safe(value.spend / value.conversions) : null,
    returnOnAdSpend: hasRevenue && value.spend > 0 ? safe(value.revenue / value.spend) : null
  };
}

/**
 * Imports aggregate ad-platform CSV metrics and, when identifiers exist, creates
 * campaign-level comparisons. It does not attribute sales or certify profitability.
 */
export function parseCampaignPerformanceCsv(csv: string, importedAt = new Date().toISOString()): CampaignPerformanceImport {
  if (typeof csv !== "string" || csv.trim().length === 0) throw fail("Choose a non-empty campaign performance CSV.");
  if (csv.length > MAX_CSV_LENGTH) throw fail("CSV exceeds the 5 MB import limit.");

  const rows = parseCsvRows(csv);
  if (rows.length < 2) throw fail("CSV must contain a header and at least one data row.");
  if (rows.length - 1 > MAX_ROWS) throw fail("CSV exceeds the 10,000-row import limit.");

  const headers = rows[0].map(normalizeHeader);
  const indexes: Record<string, number> = {};
  for (const [metric, aliases] of Object.entries(ALIASES)) {
    const index = headers.findIndex(header => aliases.includes(header));
    if (index >= 0) indexes[metric] = index;
  }

  for (const required of ["impressions", "clicks", "spend"]) {
    if (indexes[required] === undefined) {
      throw fail("CSV is missing a recognized " + required + " column. Expected columns include impressions, clicks and spend.");
    }
  }
  if (indexes.conversions === undefined && indexes.revenue === undefined) {
    throw fail("CSV must include a recognized conversions or revenue column to calculate campaign outcomes.");
  }

  let impressions = 0;
  let clicks = 0;
  let spend = 0;
  let conversions = 0;
  let revenue = 0;
  const hasConversions = indexes.conversions !== undefined;
  const hasRevenue = indexes.revenue !== undefined;
  const currencies = new Set<string>();
  const campaignGroups = new Map<string, MutableCampaign>();
  const creativeGroups = new Map<string, MutableCreative>();
  const starts: string[] = [];
  const stops: string[] = [];
  let importedRows = 0;

  for (let index = 1; index < rows.length; index += 1) {
    const row = rows[index];
    const value = (key: string) => row[indexes[key]] ?? "";
    const rowImpressions = parseMetric(value("impressions"), "impressions", index + 1);
    const rowClicks = parseMetric(value("clicks"), "clicks", index + 1);
    const rowSpend = parseMetric(value("spend"), "spend", index + 1);
    const rowConversions = hasConversions ? parseMetric(value("conversions"), "conversions", index + 1) : 0;
    const rowRevenue = hasRevenue ? parseMetric(value("revenue"), "revenue", index + 1) : 0;
    const optionalMetric = (key: string) => indexes[key] === undefined || value(key).trim() === "" ? null : parseMetric(value(key), key, index + 1);
    const rowReach = optionalMetric("reach");
    const rowVideoViews = optionalMetric("videoViews");
    const rowVideoViews3Seconds = optionalMetric("videoViews3Seconds");
    const rowVideoViews25Percent = optionalMetric("videoViews25Percent");
    const rowVideoViews50Percent = optionalMetric("videoViews50Percent");
    const rowVideoViews75Percent = optionalMetric("videoViews75Percent");
    const rowVideoViews95Percent = optionalMetric("videoViews95Percent");
    const rowVideoViews100Percent = optionalMetric("videoViews100Percent");
    const rowAverageWatchTime = optionalMetric("averageWatchTimeSeconds");

    impressions += rowImpressions;
    clicks += rowClicks;
    spend += rowSpend;
    conversions += rowConversions;
    revenue += rowRevenue;

    if (indexes.currency !== undefined) {
      const currency = value("currency").trim().toUpperCase();
      if (currency) currencies.add(currency);
    }
    if (indexes.dateStart !== undefined) {
      const date = parseDate(value("dateStart"), "start date", index + 1);
      if (date) starts.push(date);
    }
    const rowStart = indexes.dateStart === undefined ? null : parseDate(value("dateStart"), "start date", index + 1);
    const rowStop = indexes.dateStop === undefined ? null : parseDate(value("dateStop"), "end date", index + 1);
    if (rowStart && rowStop && rowStart > rowStop) {
      throw fail("Start date must not be later than end date on CSV row " + (index + 1) + ".");
    }
    if (rowStart) starts.push(rowStart);
    if (rowStop) stops.push(rowStop);

    const campaignId = indexes.campaignId === undefined ? "" : value("campaignId").trim();
    const campaignName = indexes.campaignName === undefined ? "" : value("campaignName").trim();
    if (campaignId || campaignName) {
      const key = campaignId ? "id:" + campaignId : "name:" + campaignName.toLocaleLowerCase();
      const current = campaignGroups.get(key) ?? {
        campaignId: campaignId || null,
        campaignName: campaignName || campaignId,
        rows: 0, impressions: 0, clicks: 0, spend: 0, conversions: 0, revenue: 0
      };
      current.rows += 1;
      current.impressions += rowImpressions;
      current.clicks += rowClicks;
      current.spend += rowSpend;
      current.conversions += rowConversions;
      current.revenue += rowRevenue;
      if (!current.campaignName) current.campaignName = campaignName || campaignId;
      campaignGroups.set(key, current);
    }

    const creativeId = indexes.creativeId === undefined ? "" : value("creativeId").trim();
    const creativeName = indexes.creativeName === undefined ? "" : value("creativeName").trim();
    if (creativeId || creativeName) {
      const key = creativeId ? "id:" + creativeId : "name:" + (campaignId || campaignName).toLocaleLowerCase() + ":" + creativeName.toLocaleLowerCase();
      const current = creativeGroups.get(key) ?? {
        creativeId: creativeId || null, creativeName: creativeName || creativeId,
        campaignId: campaignId || null, campaignName: campaignName || null,
        currency: indexes.currency === undefined ? null : (value("currency").trim().toUpperCase() || null),
        rows: 0, impressions: 0, reach: 0, hasReach: false, clicks: 0, spend: 0,
        conversions: 0, revenue: 0, videoViews: 0, videoViews3Seconds: 0,
        videoViews25Percent: 0, videoViews50Percent: 0, videoViews75Percent: 0,
        videoViews95Percent: 0, videoViews100Percent: 0, watchTimeWeightedTotal: 0,
        watchTimeWeight: 0, hasVideoViews: false, hasVideoViews3Seconds: false,
        hasVideoViews25Percent: false, hasVideoViews50Percent: false,
        hasVideoViews75Percent: false, hasVideoViews95Percent: false,
        hasVideoViews100Percent: false, hasWatchTime: false
      };
      current.rows += 1; current.impressions += rowImpressions; current.clicks += rowClicks;
      current.spend += rowSpend; current.conversions += rowConversions; current.revenue += rowRevenue;
      if (rowReach !== null) { current.reach += rowReach; current.hasReach = true; }
      if (rowVideoViews !== null) { current.videoViews += rowVideoViews; current.hasVideoViews = true; }
      if (rowVideoViews3Seconds !== null) { current.videoViews3Seconds += rowVideoViews3Seconds; current.hasVideoViews3Seconds = true; }
      if (rowVideoViews25Percent !== null) { current.videoViews25Percent += rowVideoViews25Percent; current.hasVideoViews25Percent = true; }
      if (rowVideoViews50Percent !== null) { current.videoViews50Percent += rowVideoViews50Percent; current.hasVideoViews50Percent = true; }
      if (rowVideoViews75Percent !== null) { current.videoViews75Percent += rowVideoViews75Percent; current.hasVideoViews75Percent = true; }
      if (rowVideoViews95Percent !== null) { current.videoViews95Percent += rowVideoViews95Percent; current.hasVideoViews95Percent = true; }
      if (rowVideoViews100Percent !== null) { current.videoViews100Percent += rowVideoViews100Percent; current.hasVideoViews100Percent = true; }
      if (rowAverageWatchTime !== null) {
        current.hasWatchTime = true;
        const weight = rowVideoViews ?? rowVideoViews3Seconds ?? rowImpressions;
        current.watchTimeWeightedTotal += rowAverageWatchTime * weight;
        current.watchTimeWeight += weight;
      }
      creativeGroups.set(key, current);
    }
    importedRows += 1;
  }

  if (currencies.size > 1) throw fail("CSV contains multiple currencies. Import one currency at a time.");
  const currency = currencies.size === 1 ? [...currencies][0] : null;
  const warnings: string[] = [
    "Imported platform-reported totals are descriptive and may use that platform's attribution window and conversion definitions.",
    "Revenue after media spend is not contribution profit; product, fulfilment, refund, tax and other operating costs are not included."
  ];
  if (!currency) warnings.push("No single currency was supplied. Confirm the ad account currency before comparing monetary values.");
  if (!hasConversions) warnings.push("No conversions column was found; CPA and conversion rate are unavailable.");
  if (!hasRevenue) warnings.push("No revenue column was found; ROAS and revenue after media spend are unavailable.");
  if (campaignGroups.size === 0) warnings.push("No campaign name or ID column was found; campaign-level comparison is unavailable.");
  if (creativeGroups.size === 0) warnings.push("No ad or creative name/ID column was found; creative-level performance and fatigue analysis are unavailable.");
  if (creativeGroups.size > 0 && indexes.videoViews3Seconds === undefined && indexes.videoViews === undefined)
    warnings.push("No video-play metric was supplied; hook and retention diagnostics are unavailable.");
  if ([...creativeGroups.values()].some(creative => creative.rows > 1 && creative.hasReach))
    warnings.push("Reach and frequency are withheld for creatives aggregated from multiple rows because row-level unique reach cannot safely be summed across dates or placements.");
  if (starts.length === 0 && stops.length === 0) warnings.push("No ISO date column was found; report coverage dates are unavailable.");

  const safe = (number: number) => Number.isFinite(number) ? number : null;
  const campaigns = [...campaignGroups.values()]
    .map(campaign => ({
      ...campaign,
      ...ratios(campaign, hasConversions, hasRevenue),
      conversions: hasConversions ? campaign.conversions : null,
      revenue: hasRevenue ? campaign.revenue : null
    }))
    .sort((left, right) => right.spend - left.spend || left.campaignName.localeCompare(right.campaignName));
  const creatives = [...creativeGroups.values()].map(creative => ({
    creativeId: creative.creativeId, creativeName: creative.creativeName,
    campaignId: creative.campaignId, campaignName: creative.campaignName, currency: creative.currency,
    rows: creative.rows, impressions: creative.impressions,
    reach: creative.hasReach && creative.rows === 1 ? creative.reach : null,
    frequency: creative.hasReach && creative.rows === 1 && creative.reach > 0 ? creative.impressions / creative.reach : null,
    clicks: creative.clicks, spend: creative.spend,
    conversions: hasConversions ? creative.conversions : null,
    revenue: hasRevenue ? creative.revenue : null,
    videoViews: creative.hasVideoViews ? creative.videoViews : null,
    videoViews3Seconds: creative.hasVideoViews3Seconds ? creative.videoViews3Seconds : null,
    videoViews25Percent: creative.hasVideoViews25Percent ? creative.videoViews25Percent : null,
    videoViews50Percent: creative.hasVideoViews50Percent ? creative.videoViews50Percent : null,
    videoViews75Percent: creative.hasVideoViews75Percent ? creative.videoViews75Percent : null,
    videoViews95Percent: creative.hasVideoViews95Percent ? creative.videoViews95Percent : null,
    videoViews100Percent: creative.hasVideoViews100Percent ? creative.videoViews100Percent : null,
    averageWatchTimeSeconds: creative.hasWatchTime && creative.watchTimeWeight > 0 ? creative.watchTimeWeightedTotal / creative.watchTimeWeight : null,
    clickThroughRatePercent: creative.impressions > 0 ? creative.clicks / creative.impressions * 100 : 0,
    costPerAcquisition: hasConversions && creative.conversions > 0 ? creative.spend / creative.conversions : null,
    returnOnAdSpend: hasRevenue && creative.spend > 0 ? creative.revenue / creative.spend : null
  })).sort((left,right)=>right.spend-left.spend||left.creativeName.localeCompare(right.creativeName));

  return {
    source: "csv",
    importedAt,
    periodStart: starts.length ? starts.sort()[0] : null,
    periodEnd: stops.length ? stops.sort().at(-1)! : starts.length ? starts.sort().at(-1)! : null,
    totals: {
      rows: importedRows,
      impressions,
      clicks,
      spend,
      conversions: hasConversions ? conversions : null,
      revenue: hasRevenue ? revenue : null,
      currency,
      clickThroughRatePercent: impressions > 0 ? clicks / impressions * 100 : 0,
      costPerClick: clicks > 0 ? safe(spend / clicks) : null,
      costPerThousandImpressions: impressions > 0 ? safe(spend / impressions * 1000) : null,
      costPerAcquisition: hasConversions && conversions > 0 ? safe(spend / conversions) : null,
      returnOnAdSpend: hasRevenue && spend > 0 ? safe(revenue / spend) : null,
      revenueAfterMediaSpend: hasRevenue ? revenue - spend : null,
      conversionRatePercent: hasConversions && clicks > 0 ? safe(conversions / clicks * 100) : null
    },
    campaigns,
    creatives,
    warnings
  };
}
