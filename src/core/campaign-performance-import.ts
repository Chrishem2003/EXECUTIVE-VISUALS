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

export type CampaignPerformanceImport = {
  source: "csv";
  importedAt: string;
  totals: CampaignPerformanceTotals;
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
  currency: ["currency", "spend currency", "account currency"]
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

/**
 * Imports aggregate ad-platform CSV metrics. It calculates descriptive ratios only;
 * it does not attribute sales, infer causality, or certify campaign profitability.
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
  let hasConversions = indexes.conversions !== undefined;
  let hasRevenue = indexes.revenue !== undefined;
  const currencies = new Set<string>();
  let importedRows = 0;

  for (let index = 1; index < rows.length; index += 1) {
    const row = rows[index];
    const value = (key: string) => row[indexes[key]] ?? "";
    impressions += parseMetric(value("impressions"), "impressions", index + 1);
    clicks += parseMetric(value("clicks"), "clicks", index + 1);
    spend += parseMetric(value("spend"), "spend", index + 1);
    if (hasConversions) conversions += parseMetric(value("conversions"), "conversions", index + 1);
    if (hasRevenue) revenue += parseMetric(value("revenue"), "revenue", index + 1);
    if (indexes.currency !== undefined) {
      const currency = value("currency").trim().toUpperCase();
      if (currency) currencies.add(currency);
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

  const safe = (value: number) => Number.isFinite(value) ? value : null;
  return {
    source: "csv",
    importedAt,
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
    warnings
  };
}
