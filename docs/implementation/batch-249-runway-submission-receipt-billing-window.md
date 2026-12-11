# Batch 249 — authoritative Runway submission-time billing reconciliation

## Changes

- Requires the provider-accepted submission timestamp persisted in the Neon submission ledger metadata before querying Runway per-generation usage.
- Removes the unsafe fallback to queue/job creation timestamps.
- If the provider task object also carries a submission timestamp, requires it to match the ledger receipt. Queue/job creation timestamps and task-status timestamps are never substitutes.
- Bounds the billing-readiness query to the current time rather than a future interval.
- Validates cursor shape consistently on readiness and settlement pages.
- Rejects non-null cursors on terminal pages and detects cursor reuse/cycles immediately.
- Preserves exact task ID, model/tool, signed credit direction, refund netting and immutable transaction evidence checks.

## Verification

The focused Runway usage resolver tests are included in the repository's server test suite. Exact-head CI is required before acceptance.

## Safety

No provider requests, paid generation, linked-workspace changes, billing mutations, hosted storage writes, migrations, staging acceptance, secrets changes, deployments or production changes were performed. Existing provider and remote-execution gates remain unchanged.
