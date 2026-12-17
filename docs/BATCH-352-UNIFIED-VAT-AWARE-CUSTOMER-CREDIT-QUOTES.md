# Batch 352 — unified VAT-aware customer-credit quotes

## Problem

The shared provider-workload price floor now includes VAT charged on payment processing fees, but the general commercial customer-credit quote engine still calculated payment fees without fee VAT. The API could therefore produce a different customer-credit price from the shared workload economics path using the same processor assumptions.

## Implementation

- Add optional `CUSTOMER_CREDIT_PAYMENT_FEE_VAT_BPS` configuration, defaulting to zero for existing installations.
- Validate the fee VAT rate between 0 and 5,000 basis points.
- Calculate the effective percentage fee inclusive of VAT with integer ceiling arithmetic.
- Apply VAT to the fixed processor fee before calculating the minimum revenue and customer-credit amount.
- Include the original fee, VAT rate, effective fee and VAT-inclusive fixed fee in the quote response.
- Extend unit and API regression coverage to verify the same assumptions reach the customer-facing quote.

## Safety

The endpoint remains an estimate-only preview. Quotes remain non-billable and do not reserve credits, authorize a provider job, mutate balances, change prices, publish subscription allowances or trigger payment collection. The new environment setting is optional and defaults to zero; no live environment value is changed by this pull request.

## Verification

The change is covered by the existing `verify:commercial-economics` suite and exact-head CI. Merge only after quality, billing self-service, provider pricing, financial intelligence and commercial release acceptance checks pass.
