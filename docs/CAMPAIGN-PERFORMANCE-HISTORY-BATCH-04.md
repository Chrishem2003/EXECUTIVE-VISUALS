# Campaign Performance History — Batch 04

## Purpose

Close the gap between browser-only ad report imports and durable, project-scoped creative learning. A normalized report can now be attached to an existing Campaign Factory delivery pack and saved as a new immutable campaign revision.

## User workflow

1. Import a supported ad-platform CSV in Campaign Factory.
2. Review aggregate and campaign-level metrics and the generated experiment hypotheses.
3. Connect or select a cloud project and create or load its campaign delivery pack.
4. Save the report to project history.
5. Reopen the project and load a saved campaign revision to inspect its report and experiment thresholds.

## Data stored

The appended `performanceSnapshot` stores:
- Snapshot schema version and capture time.
- Normalized CSV report metadata, period, aggregate totals, campaign breakdown and warnings.
- Operator-defined CTR/ROAS targets and minimum sample thresholds.

The original CSV bytes are never uploaded or stored by this feature. The saved campaign pack receives a server-calculated content hash and a monotonically increasing project revision. Prior revisions remain immutable.

## Validation and limits

- Existing owner/editor project write authorization applies.
- Snapshot shape, dates, metrics, currency labels, campaign rows and experiment thresholds are validated server-side.
- The existing campaign pack 512 KiB serialized-content limit applies.
- Report imports remain capped at 5 MiB and 10,000 source rows.
- Currency totals remain separate; missing metrics remain null.
- ROAS and revenue after media spend are not represented as contribution profit.

## Persistence behavior

The existing campaign-pack persistence adapter is reused:
- The configured Neon PostgreSQL adapter stores revisions in the project-scoped append-only campaign delivery table.
- The SQLite application adapter stores revisions in its current database and reports its durability state to the UI.
- No database migration is added or applied by this batch.

## Safety boundaries

This feature does not connect an advertising account, verify provider attribution, change campaign budgets, execute ad spend, create invoices, submit media-generation jobs or publish campaigns. Report metrics remain platform-reported observations; experiment briefs are hypotheses, not causal conclusions or forecasts.
