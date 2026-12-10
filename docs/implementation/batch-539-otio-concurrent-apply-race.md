# Batch 539 — OTIO concurrent conform apply race

## Purpose

Prove that two separately approved conform plans cannot append competing revisions against the same expected parent in the durable PostgreSQL revision store.

## Regression scenario

- Create a disposable project and two distinct approvals for the same series, season and source revision.
- Start both revision appends concurrently with `expectedParentRevisionId: null`.
- Require exactly one append to commit.
- Require the other append to fail with `OTIO_REVISION_PARENT_CONFLICT`.
- Require exactly one revision in history, at revision 1.
- Require the winning approval to be consumed and the losing approval to remain approved.

The test uses `CORE_POSTGRES_TEST_URL` and is skipped when the isolated disposable PostgreSQL test database is not configured. It does not connect to the hosted staging database.

## Concurrency boundary

The current revision store acquires a PostgreSQL transaction-scoped advisory lock keyed by project, series and season before checking the latest parent. The regression exercises that serialization boundary under two independent approvals.

## Verification

The change is committed on `test/batch-539-otio-concurrent-apply-race-2026-12-10`. Exact-head CI has not yet been observed; no test pass or staging acceptance is claimed.

## Safety

No hosted migration, staging database write, media import, provider request, customer credit operation, billing mutation, storage write, deployment, production change, merge or branch deletion.
