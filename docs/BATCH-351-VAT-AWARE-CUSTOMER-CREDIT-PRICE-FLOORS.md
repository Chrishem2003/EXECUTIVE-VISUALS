# Batch 351 — VAT-aware customer credit price floors

## Problem

The shared workload economics engine applied the payment processor percentage fee and fixed fee when calculating the minimum customer price. It did not apply VAT charged on those processor fees. The subscription approval path had already been corrected to account for this cost, but the lower-level workload-to-credit quote path could still understate the price floor.

## Implementation

- Add a bounded `paymentFeeVatBps` assumption to the shared pricing engine.
- Calculate effective percentage fees and fixed fees inclusive of VAT using integer ceiling arithmetic.
- Include VAT-inclusive fee assumptions in the returned price-floor evidence.
- Add `NEON_CUSTOMER_PAYMENT_FEE_VAT_BPS` to the isolated Neon customer-credit quote policy, defaulting to zero until explicitly configured.
- Add regression coverage for VAT-inclusive price floors, fixed-fee VAT, quote rounding, and invalid VAT configuration.

## Safety and rollout

This changes quote calculation logic only. It does not change any configured environment variable, live credit balance, customer price, subscription allowance, provider routing, checkout, or production deployment. The new environment variable remains optional and defaults to zero. Finance owners must set the applicable value in staging after confirming the processor's fee-tax treatment.

## Verification

Run:

- `npm run verify:workload-economics`
- `node --test server/tests/neon-customer-credit-policy.test.mjs`
- `npm run typecheck`
- Relevant commercial-economics and billing suites.

Require exact-head CI before merge. Staging integration branch only.
