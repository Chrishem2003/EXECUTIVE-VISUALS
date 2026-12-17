# Batch 356 — invoice-backed evidence provenance and query completeness

Date: 17 December 2026  
Target: canonical staging integration branch  
Status: submitted for exact-head verification

## Change

The read-only subscription allowance simulator now returns the provenance needed to review an evidence-backed scenario without treating the result as an allowance publication.

The response includes:

- Reporting period start and end.
- Evidence capture timestamp.
- Deterministic SHA-256 digest of the exact accepted invoice-attribution and settled-reservation sample.
- A sample-completeness decision.
- Row counts, query-attempt status and explicit row-cap flags for candidate usage events, expanded usage events, invoice attribution links and credit reservations.
- Null values for evidence-derived fields when the corresponding query was not run or the sample was truncated.

The query remains fail-closed. Hitting the 1,000-row candidate or supporting-query cap makes the sample incomplete and prevents an allowance quantity from being calculated. The API does not substitute provider estimates or browser-supplied evidence.

## Tests

Expanded API regressions verify complete five-job evidence metadata, exact evidence digest presence, capture timestamp, reporting period, per-source row counts, and the 1,000-row truncation path. The truncated path confirms dependent queries are not run and no evidence digest or allowance is returned.

Run:

```sh
node --test server/tests/subscription-allowance-simulation-api.test.mjs
node --test server/tests/subscription-credit-cost-evidence.test.mjs
node --test server/tests/subscription-allowance-profitability.test.mjs
npm run verify:financial-intelligence
npm run verify:commercial-economics
```

## Commercial and safety boundary

This is read-only finance intelligence and evidence observability. It does not change plan prices, publish credit quantities, grant or reserve credits, modify subscriptions, activate checkout, call generation providers, write financial ledgers, apply migrations or deploy production.
