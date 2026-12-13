# Batch 268 — invoice-backed subscription allowance simulator

## Purpose

Calculate a conservative, non-binding subscription credit allowance from reconciled provider invoices and settled customer-credit reservations. The simulator is finance-admin-only, read-only and never publishes entitlements.

## Evidence requirements

- Read usage events from `executive_visuals.ai_usage_cost_events` for one reporting month.
- Read immutable invoice attribution from `executive_visuals.financial_cost_attribution_links`.
- Read settled customer-credit reservations from `executive_visuals.billing_credit_reservations`.
- Require exactly one settled reservation per job and exactly one immutable invoice attribution per usage event.
- Exclude failed, partial, ambiguous, non-USD, duplicate, missing or unsettled records.
- Require at least five complete jobs and a complete, non-truncated evidence sample.
- Round blended provider cost per platform credit upward to the next USD cent.

## Pricing model

The simulator applies monthly plan price, payment processing percentage and fixed fees, VAT on payment fees, refund reserve, support reserve, infrastructure reserve and a target contribution margin. It reports a maximum scenario allowance only when verified cost evidence is available.

The default plan prices ($9, $29, $79 and $199) are proposed hypotheses, not published offers. All computed allowances remain `publishable=false`; a separate finance/product approval and explicit entitlement publication process are required.

## Security

- Only a finance administrator can call the endpoint.
- Browser input is limited to scenario assumptions and a reporting month.
- Browser-supplied provider costs, invoice references and evidence are rejected.
- All evidence is fetched server-side using the service-role database client.
- The API is read-only and does not write plan prices, credit grants, subscription entitlements, invoices, refunds or provider requests.
- A row-capped or incomplete evidence sample produces no allowance estimate.

## Acceptance

1. Node tests cover evidence calculation, missing/ambiguous attribution, non-USD costs, insufficient sample size and server-only evidence.
2. Billing CI runs the allowance model, evidence derivation and API contract tests against controlled REST fixtures.
3. Finance workspace displays the measured evidence and scenario allowances with explicit non-publication status.
4. No hosted migration, staging data change, production deployment or live provider charge is part of this batch.

## Operational note

The simulator should be run only after provider invoices have been imported and reconciled for the selected month. It is historical cost evidence, not a guarantee of future provider pricing or customer usage.
