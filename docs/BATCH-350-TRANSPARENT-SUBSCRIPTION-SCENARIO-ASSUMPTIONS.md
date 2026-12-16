# Batch 350 — transparent subscription scenario assumptions

## Finding

The invoice-backed subscription allowance simulator accepted and calculated the fee, fee-VAT, margin, refund, fixed-payment, support and infrastructure assumptions. The customer-facing admin result displayed invoice evidence and scenario allowances, but did not echo the exact validated assumptions used for that result. This made a finance review harder to reproduce and left the VAT treatment hidden after calculation.

## Implementation

- Return the validated scenario assumptions from the finance API alongside the simulation and server-derived invoice evidence.
- Preserve server-side defaults for optional reserves and payment-fee VAT in the returned assumption record.
- Display the exact margin, payment fee, fee VAT, refund reserve, fixed fee, support reserve and infrastructure reserve next to the measured evidence and plan scenarios.
- Add API regression coverage for the exact assumption echo and a UI contract test ensuring those returned values are visible.

## Safety

Read-only scenario and presentation change. Does not change plan prices, grant credits, publish allowances, mutate subscriptions, enable checkout, call providers, alter hosted database records or deploy services. Existing dual-approval and publication controls remain unchanged.

## Verification

Require exact-head Quality, Financial Intelligence and Billing self-service checks before merge. Staging branch only.
