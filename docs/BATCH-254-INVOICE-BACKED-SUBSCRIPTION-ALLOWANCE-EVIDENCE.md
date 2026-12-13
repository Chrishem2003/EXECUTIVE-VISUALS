# Batch 254 — Invoice-backed subscription allowance evidence

## Objective

Connect the finance-admin subscription allowance simulator to the existing invoice-posting attribution and settled customer-credit reservation records. Provider estimates and browser-supplied cost evidence are never accepted as realized cost.

## Measurement rules

- Select a reporting month using its first UTC calendar day.
- Identify candidate jobs from metered usage events in that month, then retrieve all usage events for each candidate job so a partially failed job is excluded.
- Require exactly one immutable invoice attribution per usage event, in USD, with valid invoice-import and invoice-line identifiers.
- Require exactly one settled customer-credit reservation per job with positive actual credits.
- Sum invoice-attributed USD cents and settled platform credits across complete jobs; round blended cost per platform credit upward to a whole USD cent.
- Require at least five fully reconciled jobs. Any bounded query reaching its row cap or aggregate cap marks the sample incomplete and prevents an allowance calculation.
- Query identifier batches are capped at 100 values to avoid oversized PostgREST request URLs; the aggregate evidence window remains bounded to fewer than 1,000 rows.

## Commercial model

The simulator calculates scenario-only included-credit ceilings for the proposed $9, $29, $79 and $199 monthly plan hypotheses. It includes payment fee, VAT on the payment fee, refund reserve, support reserve, infrastructure reserve and target gross margin.

The server rejects browser-supplied provider costs, evidence objects and approval flags. Each result is explicitly marked as not publishable. No plan catalogue, customer entitlement, payment, wallet or ledger is changed.

## Safety and rollout

- Finance-admin-only API.
- Read-only server-side evidence queries.
- No database migration or schema mutation.
- No invoice posting, provider call, payment, credit grant, subscription change or deployment.
- Staging acceptance and separate finance/product approval are still required before publishing allowances.
