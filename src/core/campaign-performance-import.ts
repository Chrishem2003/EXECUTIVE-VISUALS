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

export type CampaignPerformanceImport = {
  source: "csv";
  importedAt: string;
  periodStart: string | null;
  periodEnd: string | null;
  totals: CampaignPerformanceTotals;
  campaigns: CampaignPerformanceBreakdown[];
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
  dateStop: ["date stop", "end date", "report end date"]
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

    if (indexes.campaignId !== undefined || indexes.campaignName !== undefined) {
      const campaignId = indexes.campaignId === undefined ? "" : value("campaignId").trim();
      const campaignName = indexes.campaignName === undefined ? "" : value("campaignName").trim();
      const key = campaignId ? "id:" + campaignId : campaignName ? "name:" + campaignName.toLocaleLowerCase() : "";
      if (key) {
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
    warnings
  };
}
