# Batch 351 — VAT-aware provider-credit pricing

## Finding

The shared workload-economics price floor included the payment-processing percentage fee and fixed fee, but did not include VAT applied to those fees. The same engine prices both forecasts and verified actual-cost settlement in the customer-credit bridge. This could understate the required customer charge and reduce realized margin where the payment provider charges VAT on processing fees.

## Implementation

- Add a bounded `paymentFeeVatBps` assumption to the shared pricing engine.
- Calculate the VAT-inclusive effective percentage fee using upward integer rounding.
- Apply the same VAT rate to the fixed payment fee before calculating the price floor.
- Return both the original and VAT-inclusive/effective fee assumptions for auditability.
- Add `NEON_CUSTOMER_PAYMENT_FEE_VAT_BPS` to the server-owned customer-credit quote policy; preserve zero as the compatibility default until a provider-specific rate is configured.
- Add regression coverage for percentage fee VAT, fixed fee VAT, and credit rounding against the VAT-inclusive floor.

## Operational note

Payment fees must be configured for the actual gateway, payment method, settlement currency and merchant agreement. Do not treat one Uganda gateway's public fee as the rate for another gateway. For example, Flutterwave's current Uganda public pricing lists 3% for local wallets/mobile money and 4.8% for local cards, excluding VAT; Pesapal publishes transaction-based pricing but its FAQ directs merchants to its pricing page for the applicable rate. Source evidence belongs in the finance rate-card/evidence workflow, not as a universal hardcoded default.

## Safety

Pricing/quote calculation only. No plan prices or credit allowances are published, no customer balances are changed, no checkout or provider generation is activated, no hosted database migration is applied, and no production or Render resource is modified.

## Verification

Require exact-head Quality, Financial Intelligence, Billing self-service, provider pricing/margin and commercial release checks before merge.
