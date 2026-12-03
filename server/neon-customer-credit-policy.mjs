import { priceProviderOperation } from "./provider-profit-pricing.mjs";

function parseCreditRate(value) {
  const text = String(value ?? "").trim();
  if (!/^\d+$/.test(text)) throw new Error("NEON_CUSTOMER_CREDITS_PER_USD must be an explicitly configured positive integer.");
  const rate = Number(text);
  if (!Number.isSafeInteger(rate) || rate < 1 || rate > 1_000_000) {
    throw new Error("NEON_CUSTOMER_CREDITS_PER_USD must be between 1 and 1,000,000.");
  }
  return rate;
}

function parsePolicies(value) {
  let parsed;
  try { parsed = JSON.parse(String(value || "[]")); }
  catch { throw new Error("PROVIDER_COMMERCIAL_PRICING_POLICIES_JSON must be valid server-owned JSON."); }
  if (!Array.isArray(parsed)) throw new Error("PROVIDER_COMMERCIAL_PRICING_POLICIES_JSON must be an array.");
  return parsed;
}

/**
 * Server-owned Neon customer-credit policy. The approved provider spend ceiling
 * is priced before enqueue; the immutable policy snapshot is persisted with
 * each job and reused when actual provider usage is settled after a restart.
 */
export function createNeonCustomerCreditQuotePolicy({ env = process.env } = {}) {
  const legacyRate = parseCreditRate(env.NEON_CUSTOMER_CREDITS_PER_USD);
  const policies = parsePolicies(env.PROVIDER_COMMERCIAL_PRICING_POLICIES_JSON);
  return Object.freeze(({ currency, amountMicros, provider, model, shot = {}, commercialPolicySnapshot: persistedSnapshot = null } = {}) => {
    if (currency !== "USD" || !Number.isSafeInteger(amountMicros) || amountMicros < 1) {
      const error = new Error("Neon staging customer-credit policy requires a verified USD quote amount; premium commercial pricing also requires an exact provider/model.");
      error.code = "VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID";
      throw error;
    }

    const persisted = persistedSnapshot;
    const exactProvider = typeof provider === "string" && provider.trim() ? provider : null;
    const exactModel = typeof model === "string" && model.trim() ? model : null;
    const configured = exactProvider && exactModel ? policies.find(policy => policy?.provider === exactProvider && policy?.model === exactModel &&
      policy?.operation === "video.generate") : null;
    const policy = persisted || configured;
    const requiresCommercialPolicy = ["replicate", "google-veo", "heygen"].includes(exactProvider);

    if (!policy && requiresCommercialPolicy) {
      const error = new Error("An exact-model commercial pricing policy is required before Neon provider execution.");
      error.code = "PROVIDER_PROFIT_POLICY_REQUIRED";
      throw error;
    }

    if (policy) {
      if (policy.provider !== provider || policy.model !== model || policy.operation !== "video.generate" ||
          !Number.isFinite(policy.targetGrossMargin) || !Number.isSafeInteger(policy.creditsPerUsd) ||
          policy.creditsPerUsd < 1 || policy.creditsPerUsd > 1_000_000_000) {
        const error = new Error("Persisted commercial pricing snapshot does not match the Neon provider operation.");
        error.code = "PROVIDER_PROFIT_POLICY_INVALID";
        throw error;
      }
      const normalized = Object.freeze({
        provider, model, operation: "video.generate",
        operatingCostUsd: policy.operatingCostUsd ?? 0,
        paymentFeeRate: policy.paymentFeeRate ?? 0,
        paymentFeeFixedUsd: policy.paymentFeeFixedUsd ?? 0,
        targetGrossMargin: policy.targetGrossMargin,
        minimumMarkup: policy.minimumMarkup ?? 0,
        creditsPerUsd: policy.creditsPerUsd
      });
      const priced = priceProviderOperation({
        providerCostUsd: amountMicros / 1_000_000,
        currency,
        operatingCostUsd: normalized.operatingCostUsd,
        paymentFeeRate: normalized.paymentFeeRate,
        paymentFeeFixedUsd: normalized.paymentFeeFixedUsd,
        targetGrossMargin: normalized.targetGrossMargin,
        minimumMarkup: normalized.minimumMarkup,
        creditsPerUsd: normalized.creditsPerUsd
      });
      return Object.freeze({ credits: priced.customerCredits, commercialPolicySnapshot: normalized });
    }

    const credits = (BigInt(amountMicros) * BigInt(legacyRate) + 999_999n) / 1_000_000n;
    if (credits < 1n || credits > 100_000_000n) {
      const error = new Error("The production charge exceeds the configured customer-credit bounds.");
      error.code = "VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID";
      throw error;
    }
    return Number(credits);
  });
}
