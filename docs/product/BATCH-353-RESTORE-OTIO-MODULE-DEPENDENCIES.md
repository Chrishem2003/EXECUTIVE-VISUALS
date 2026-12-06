# Batch 353 — Restore Series Producer OTIO dependencies on the PostgreSQL integration branch

## Problem

The PostgreSQL/Seedance feature branch contains imports in `src/platform/app.ts` and `verify:series` script entries for five Series Producer modules that were present on the parallel OTIO branch but absent from this branch. This made the combined branch fail TypeScript/build checks even when the individual Seedance implementation tests passed.

## Implemented

Restores the exact tested module and test files required by the existing application imports and verification script:

- `series-season-production-pack.ts`
- `season-edit-assembly.ts`
- `season-open-timeline-io.ts`
- `season-open-timeline-reconciliation.ts`
- `season-otio-conform-plan.ts`

Also restores their five corresponding server test files.

## Integration strategy

This is a selective dependency restoration, not a wholesale merge of the parallel branch. It avoids importing unrelated feature history or changing unrelated product behavior. Existing dependencies such as `series-production.ts`, continuity/readiness audits and the Batch 339 conform-apply module are retained from the target branch.

## Release gate

CI must verify TypeScript, build and the restored Series Producer test suite. This change does not change database schema, provider credentials, billing, remote execution, deployment settings or production data.
