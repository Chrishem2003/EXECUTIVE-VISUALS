# Agency business intelligence — Batch 01

This batch adds a deterministic action queue to the client engagement and profitability desk.

## Customer value
- Turns project-entered financial and delivery data into prioritized operational actions.
- Highlights overdue receivables, production-budget overruns, negative or low margins, overdue engagements and deliverables, revision overruns, missing delivery plans and near-term due dates.
- Keeps financial summaries grouped by currency; no exchange rates or cross-currency totals are invented.
- Provides an exportable action-plan CSV with formula-injection protection for text fields.

## Rules and limitations
- The assessment is advisory and deterministic. It does not issue invoices, contact customers, change engagement records, approve spend or confirm payments.
- The 15% low-margin threshold is an operational warning, not accounting advice; agencies should configure their own target policy in a future settings batch.
- Due dates are evaluated against an explicit local calendar date supplied by the UI. Tests use fixed dates.
- Only project-scoped engagements already available to the current user are assessed.

## Acceptance
Run `npm run verify:agency-action-plan`, `npm run typecheck` and `npm run build`.
