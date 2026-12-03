import test from "node:test";
import assert from "node:assert/strict";
import { createNeonCustomerCreditQuotePolicy } from "../neon-customer-credit-policy.mjs";

test("uses one deterministic integer-micro USD conversion for approval and actual settlement", () => {
  const quote = createNeonCustomerCreditQuotePolicy({ env: { NEON_CUSTOMER_CREDITS_PER_USD: "100" } });
  assert.equal(quote({ currency: "USD", amountMicros: 1_000_000 }), 100);
  assert.equal(quote({ currency: "USD", amountMicros: 1_250_000 }), 125);
  assert.equal(quote({ currency: "USD", amountMicros: 1 }), 1);
});

test("rejects non-USD, zero, fractional-micro and unsafe actual charges", () => {
  const quote = createNeonCustomerCreditQuotePolicy({ env: { NEON_CUSTOMER_CREDITS_PER_USD: "250" } });
  for (const input of [
    { currency: "EUR", amountMicros: 1_000_000 },
    { currency: "USD", amountMicros: 0 },
    { currency: "USD", amountMicros: 1.5 },
    { currency: "USD", amountMicros: Number.MAX_SAFE_INTEGER + 1 }
  ]) {
    assert.throws(() => quote(input), error => error.code === "VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID");
  }
});

test("requires a bounded explicit positive conversion rate", () => {
  for (const value of [undefined, "", "0", "-1", "1.5", "1000001", "NaN"]) {
    assert.throws(() => createNeonCustomerCreditQuotePolicy({
      env: { NEON_CUSTOMER_CREDITS_PER_USD: value }
    }), /NEON_CUSTOMER_CREDITS_PER_USD/);
  }
});


test("prices Neon commercial provider reserves with margin, overhead and payment fees", () => {
  const quote = createNeonCustomerCreditQuotePolicy({ env: {
    NEON_CUSTOMER_CREDITS_PER_USD: "100",
    PROVIDER_COMMERCIAL_PRICING_POLICIES_JSON: JSON.stringify([{
      provider: "replicate", model: "owner/video-model", operation: "video.generate",
      targetGrossMargin: 0.5, operatingCostUsd: 0.01, paymentFeeRate: 0.03,
      paymentFeeFixedUsd: 0.1, minimumMarkup: 0.25, creditsPerUsd: 100
    }])
  }});
  const result = quote({ currency: "USD", amountMicros: 2_000_000, provider: "replicate", model: "owner/video-model" });
  assert.equal(result.credits, 449);
  assert.equal(result.commercialPolicySnapshot.targetGrossMargin, 0.5);
  assert.equal(result.commercialPolicySnapshot.model, "owner/video-model");
});

test("reuses the persisted Neon pricing snapshot after environment policy changes", () => {
  const first = createNeonCustomerCreditQuotePolicy({ env: {
    NEON_CUSTOMER_CREDITS_PER_USD: "100",
    PROVIDER_COMMERCIAL_PRICING_POLICIES_JSON: JSON.stringify([{
      provider: "replicate", model: "owner/video-model", operation: "video.generate",
      targetGrossMargin: 0.5, operatingCostUsd: 0.01, paymentFeeRate: 0.03,
      paymentFeeFixedUsd: 0.1, minimumMarkup: 0.25, creditsPerUsd: 100
    }])
  }});
  const reserved = first({ currency: "USD", amountMicros: 2_000_000, provider: "replicate", model: "owner/video-model" });
  const restarted = createNeonCustomerCreditQuotePolicy({ env: {
    NEON_CUSTOMER_CREDITS_PER_USD: "500",
    PROVIDER_COMMERCIAL_PRICING_POLICIES_JSON: JSON.stringify([{
      provider: "replicate", model: "owner/video-model", operation: "video.generate",
      targetGrossMargin: 0.8, operatingCostUsd: 0.2, paymentFeeRate: 0.1,
      paymentFeeFixedUsd: 0.5, minimumMarkup: 0.5, creditsPerUsd: 500
    }])
  }});
  const settled = restarted({
    currency: "USD", amountMicros: 1_000_000, provider: "replicate", model: "owner/video-model",
    shot: { commercialPolicySnapshot: reserved.commercialPolicySnapshot },
    commercialPolicySnapshot: reserved.commercialPolicySnapshot
  });
  assert.equal(reserved.credits, 449);
  assert.equal(settled.credits, 237);
  assert.deepEqual(settled.commercialPolicySnapshot, reserved.commercialPolicySnapshot);
});

test("blocks premium Neon providers when their exact-model commercial policy is missing", () => {
  const quote = createNeonCustomerCreditQuotePolicy({ env: { NEON_CUSTOMER_CREDITS_PER_USD: "100" } });
  assert.throws(() => quote({
    currency: "USD", amountMicros: 1_000_000, provider: "google-veo", model: "veo-3.1-generate-001"
  }), error => error.code === "PROVIDER_PROFIT_POLICY_REQUIRED");
});


test("ignores browser/approval-shot supplied pricing snapshots when establishing the reservation", () => {
  const quote = createNeonCustomerCreditQuotePolicy({ env: {
    NEON_CUSTOMER_CREDITS_PER_USD: "100",
    PROVIDER_COMMERCIAL_PRICING_POLICIES_JSON: JSON.stringify([{
      provider: "replicate", model: "owner/video-model", operation: "video.generate",
      targetGrossMargin: 0.5, operatingCostUsd: 0.01, paymentFeeRate: 0.03,
      paymentFeeFixedUsd: 0.1, minimumMarkup: 0.25, creditsPerUsd: 100
    }])
  }});
  const untrusted = { provider: "replicate", model: "owner/video-model", operation: "video.generate",
    operatingCostUsd: 0, paymentFeeRate: 0, paymentFeeFixedUsd: 0,
    targetGrossMargin: 0.01, minimumMarkup: 0, creditsPerUsd: 1 };
  const result = quote({ currency: "USD", amountMicros: 2_000_000,
    provider: "replicate", model: "owner/video-model", shot: { commercialPolicySnapshot: untrusted } });
  assert.equal(result.credits, 449);
  assert.notDeepEqual(result.commercialPolicySnapshot, untrusted);
});
