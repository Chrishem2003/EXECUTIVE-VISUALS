# Batch 327 — Campaign Performance CSV Import

## Purpose

Make campaign performance reporting practical at agency scale by importing exported platform report rows in one validated, undoable timeline operation.

## Included

- RFC-style CSV parsing with quoted fields, escaped quotes, commas and embedded line breaks.
- 2 MB file limit and 500-row import limit.
- Header mapping for camelCase and snake_case campaign reporting fields.
- Supports Meta, TikTok, YouTube, manual and other source labels.
- Currency-aware major-unit parsing, including zero-decimal currencies such as UGX and JPY.
- Optional source row IDs, production costs, refunds and attribution fields with explicit defaults.
- Whole-file validation before timeline mutation.
- Atomic append of all rows; duplicate source IDs, invalid values or ledger capacity failures reject the whole import.
- If a saved campaign variant plan exists, every imported variant ID and channel must match that plan.
- Browser-side file parsing; data is saved through the existing timeline persistence and undo/revision workflow.
- Focused parser tests, editor integration tests and CI workflow step.

## Required headers

`campaignName,variantId,channel,periodStart,periodEnd,currency,impressions,clicks,conversions,adSpend,grossRevenue`

Optional headers include `source`, `sourceRecordId`, `productionCost`, `refunds`, `attributionModel` and `attributionWindow`. Use ISO date values (`YYYY-MM-DD`) and period totals that do not overlap with previously imported cumulative reports.

## Evidence and safety boundaries

This imports user-selected CSV exports; it is not a live OAuth integration with Meta, TikTok or YouTube. Source-specific attribution and reporting definitions remain recorded rather than normalized into a false common standard. The parser does not infer missing revenue or costs. Imported figures must be reconciled with the source platform and accounting records.

No provider usage, credit deductions, database migrations, new storage, paid infrastructure or production deployment.
