const OUTPUT_SURCHARGES = Object.freeze({
  mp4: 0,
  prores: 5,
  png_sequence: 5,
  sdr_rec709_10bit: 20
});

const fail = (message, code = "RUNWAY_ALEPH2_QUOTE_INVALID") =>
  Object.assign(new Error(message), { code });

/**
 * Public Runway Dev Aleph 2.0 pricing, expressed in integer credits.
 * One credit is USD 0.01. Output surcharges are added to the 28-credit/second
 * model rate; the 56-credit minimum applies to the base generation charge.
 */
export function quoteRunwayAleph2({
  durationSeconds, outputFormat = "mp4", width = null, height = null
} = {}) {
  if (!Number.isFinite(durationSeconds) || durationSeconds < 2 || durationSeconds > 30) {
    throw fail("Aleph 2.0 quote duration must be between 2 and 30 seconds.");
  }
  if (!Object.hasOwn(OUTPUT_SURCHARGES, outputFormat)) {
    throw fail("Aleph 2.0 output format is not supported by the published pricing schedule.");
  }
  if ((width === null) !== (height === null) ||
      width !== null && (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1)) {
    throw fail("Aleph 2.0 quote dimensions must be supplied as a valid width/height pair.");
  }
  if (outputFormat === "sdr_rec709_10bit" && width === null) {
    throw fail("Aleph 2.0 10-bit SDR pricing requires verified source dimensions to select the correct 4 MP surcharge.");
  }
  const billableSeconds = Math.ceil(durationSeconds);
  const baseCredits = Math.max(56, billableSeconds * 28);
  const surchargeRate = outputFormat === "sdr_rec709_10bit" && width !== null && width * height > 4_000_000
    ? 40
    : OUTPUT_SURCHARGES[outputFormat];
  const credits = baseCredits + billableSeconds * surchargeRate;
  if (!Number.isSafeInteger(credits) || credits < 1 || credits > 100_000) {
    throw fail("Aleph 2.0 quote exceeds the supported billing bounds.");
  }
  return Object.freeze({
    model: "aleph2",
    outputFormat,
    billableSeconds,
    baseCredits,
    surchargeCredits: billableSeconds * surchargeRate,
    width,
    height,
    credits,
    currency: "USD",
    amountMicros: credits * 10_000
  });
}

export function createRunwayAleph2PreflightQuote({
  adapterId = "runway:aleph2",
  requestHash,
  durationSeconds,
  outputFormat = "mp4",
  width = null,
  height = null,
  now = () => new Date(),
  ttlSeconds = 300
} = {}) {
  if (typeof adapterId !== "string" || !adapterId.trim() || adapterId.length > 80 ||
      !/^[a-f0-9]{64}$/i.test(String(requestHash || "")) ||
      typeof now !== "function" || !Number.isInteger(ttlSeconds) || ttlSeconds < 30 || ttlSeconds > 900) {
    throw fail("Aleph 2.0 preflight identity, request hash or expiry is invalid.");
  }
  const issued = now();
  const issuedAt = issued instanceof Date ? issued.getTime() : Date.parse(issued);
  if (!Number.isFinite(issuedAt)) throw fail("Aleph 2.0 preflight clock is invalid.");
  const quote = quoteRunwayAleph2({ durationSeconds, outputFormat, width, height });
  const pricingVersion = "runway-public-pricing-2026-12-01";
  return Object.freeze({
    verified: true,
    adapterId,
    model: "aleph2",
    estimatedCostMicros: quote.amountMicros,
    currency: quote.currency,
    requestHash: requestHash.toLowerCase(),
    expiresAt: new Date(issuedAt + ttlSeconds * 1000).toISOString(),
    evidenceId: pricingVersion + ":" + outputFormat + ":" + quote.billableSeconds + "s" +
      (quote.width === null ? "" : ":" + quote.width + "x" + quote.height),
    pricing: quote
  });
}
