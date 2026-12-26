# Batch 390 — evidence-preserving profitability export

## Customer and commercial outcome
Finance administrators can now export the authoritative customer profitability overview as a spreadsheet-safe CSV. The export brings customer-level recurring revenue, directly attributed cost, contribution, gross margin, acquisition channel, CAC/payback and available LTV indicators together with currency summaries and separately identified shared costs.

This closes a practical operating gap: the existing profitability intelligence was available through an admin API, but finance teams lacked a safe, portable report for management review and client-account profitability analysis.

## Delivered
- Add `GET /api/admin/finance/profitability/export.csv`.
- Reuse the existing `financial_profitability_overview` RPC and authenticated admin gate; do not create a second financial data source.
- Export customer rows, currency summary rows and shared-cost rows in one typed CSV.
- Include period, generation timestamp and report limitations.
- Preserve currency isolation and integer minor-unit amounts.
- Leave unavailable CAC/LTV fields blank rather than estimating missing evidence.
- Keep shared overhead explicitly separate; do not allocate it without an approved allocation policy.
- Neutralize spreadsheet formula injection in text cells and correctly quote CSV delimiters.
- Bound row counts and reject malformed IDs, dates, currencies, text and monetary values.
- Add module and API regression tests plus `npm run verify:financial-profitability-export`.

## API response
The endpoint returns a structured export payload with filename, content type, CSV contents, row count, reporting period and limitations. The authenticated admin UI can use this payload to initiate a download without exposing the report to customer sessions.

## Verification
```sh
npm run verify:financial-profitability-export
npm run typecheck
npm run build
```

## Accounting and safety boundaries
- Read-only management reporting; no ledger posting, subscription mutation, provider-cost rewrite, refund, payment or customer balance change.
- Direct contribution uses the existing recorded customer revenue and directly attributed cost report.
- Shared costs remain separately disclosed unless the existing approved allocation process has recorded an allocation.
- CAC and LTV are only exported when the authoritative report supplies them.
- This is management accounting, not statutory revenue recognition, tax advice or an audited financial statement.
- No migration, staging write, production change, deployment or paid infrastructure.
