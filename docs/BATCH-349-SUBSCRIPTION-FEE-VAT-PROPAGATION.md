# Batch 349 — subscription payment-fee VAT propagation

## Problem

The scenario calculator accepts `paymentFeeVatBps` and includes VAT on the payment-processing fee in its provider-cost budget. The durable allowance-proposal endpoint previously rejected that input, and the approval packet did not include the VAT assumption in its immutable proposal/hash. As a result, a scenario could be calculated with a fee-VAT reserve that was silently omitted when creating the finance/product approval record.

## Change

- Accept `paymentFeeVatBps` on the server-side proposal request allowlist.
- Carry the validated fee-VAT basis points from the scenario simulator into the approval-packet factory.
- Persist the value in the immutable proposal assumptions, so it is covered by the proposal hash and must be re-approved if changed.
- Keep the default at zero for existing callers that do not provide the assumption.
- Add unit and API regression coverage proving the value survives proposal creation and changes the proposal hash.

## Safety

This is a staging code change only. It does not publish subscription allowances, alter plan prices, grant credits, enable checkout, make provider calls, or mutate hosted database records. Existing finance/product dual approval and independent publication controls remain mandatory.

## Verification

Run the subscription allowance approval, profitability, persistence and financial-intelligence test suites plus the complete exact-head quality workflow. Merge only to the canonical staging integration branch after all required checks pass.
