# Batch 432 — PostgreSQL OTIO acceptance integration

This batch closes the missing end-to-end acceptance test from the Batch 350 stack.

## Included
- Role-boundary checks for owner, editor, reviewer, viewer and unrelated tenants.
- Concurrent approved conform application and stale-parent rejection.
- Immutable snapshot and revision-lineage verification.
- Tenant isolation across project, approval and conform execution records.
- A dedicated package script and CI step that run the acceptance suite against the disposable PostgreSQL service.

## Safety
The test uses disposable PostgreSQL fixtures and does not apply hosted migrations or modify customer data. It does not enable the production or staging cutover gates.

The acceptance test is included in the disposable PostgreSQL CI lane and must pass on the exact integration head before merge.

Final acceptance candidate: this PR includes the calendar-safe billing test fixtures discovered during the first full quality run.
