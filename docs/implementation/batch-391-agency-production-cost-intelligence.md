# Batch 391 — agency project production cost intelligence

## Customer and commercial outcome
Agency owners need to see the actual production economics of each client project, not only a shared credit balance. This batch adds a read-only project report that combines immutable AI usage-cost events with project credit-pool settlement evidence.

## Delivered
- Add owner-only `GET /api/cloud/projects/:projectId/production-cost-report?periodStart=YYYY-MM-DD&periodEnd=YYYY-MM-DD`.
- Add `get_project_production_cost_report`, a service-role-only PostgreSQL RPC.
- Summarize provider/model/operation usage by currency and evidence class.
- Separate provider-reported cost, catalog estimates and unpriced events.
- Show member-attributed project credit reservations, settled credits, open reservations and released reservations.
- Include bounded event-level evidence rows for investigation.
- Treat both period dates as inclusive; allow 1–93 calendar days and limit event details to 5,000 rows.
- Require an existing, non-archived project owned by the authenticated project owner.
- Keep project credits and provider money in separate units; do not invent an exchange rate.
- Preserve failed generations because provider billing may still apply.
- Explicitly disclose that provider-reported usage is not invoice-confirmed until reconciled.

## API contract
```http
GET /api/cloud/projects/{projectId}/production-cost-report?periodStart=2026-12-01&periodEnd=2026-12-27 (inclusive)
```

The response contains:
- `byProviderModel`: provider, model, operation, currency, evidence basis, event counts and known cost.
- `byCurrencyAndEvidence`: totals that never combine currencies or evidence classes.
- `memberUsage`: reserved, settled, open and released project credits by member.
- `events`: bounded event-level production evidence.
- `limitations`: explicit accounting and attribution boundaries.

## Verification
```sh
npm run verify:agency-production-cost-report
npm run typecheck
npm run build
```

## Safety
Read-only report. No project credit mutation, ledger posting, provider invocation, model routing, invoice attribution, cost allocation, payment, subscription mutation or credit-to-currency conversion. No production deployment or staging migration application. The new SQL migration must be reviewed and applied only through the approved staging-first migration process.
