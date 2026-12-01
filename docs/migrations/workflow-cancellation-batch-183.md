# Batch 183 — Atomic PostgreSQL workflow cancellation

## Delivered

Adds `executive_visuals.cancel_workflow_run_v1` and a server-side client repository.

The operation is a single PostgreSQL transaction. It resolves and locks the workflow run and its durable queue job, authorizes the actor, terminalizes the run, skips unfinished nodes, cancels the job, invalidates the worker lease and appends cancellation events.

## Safety properties

- Personal workflows can be cancelled only by their owner.
- Project workflows can be cancelled by the project owner or an active project editor; viewers and reviewers cannot cancel.
- Archived projects cannot be cancelled through this operation.
- Run, queue job and unfinished node updates commit atomically.
- Active worker lease owner, token, expiry and heartbeat are cleared in the same transaction.
- A stale worker's later lease-fenced state write returns false.
- The actor/request UUID pair is serialized with a transaction-scoped advisory lock.
- Repeating the same request ID for the same run replays successfully without duplicate events.
- Reusing a request ID for a different run is rejected as an idempotency conflict.
- Cancellation reason payloads are bounded and normalized.
- RPC execution is revoked from public, anon and authenticated; only service_role can invoke it.

## Verification

```sh
npm run verify:cloud-workflow-cancellation
```

The dedicated test covers RPC request construction, modern Supabase secret-key headers, input validation, authorization/idempotency/database errors, malformed and oversized responses, timeout normalization, and SQL integration fixture coverage.

The existing disposable PostgreSQL workflow integration script now also tests personal cancellation, project editor/viewer authorization, idempotent replay, terminal node state, queue lease invalidation and stale worker rejection. GitHub Actions must execute this script before the database behavior is called verified.

## Integration boundary

This batch adds the durable cancellation primitive and server-side RPC client. It does not yet replace the SQLite-backed HTTP cancellation route or executor. The active API/executor cutover, durable approval/requeue, worker notification, asset and usage accounting, and historical source recovery remain open under issue #953.

## Safety

- Migration is committed but not applied to staging or production.
- No live Supabase calls from unit tests.
- No deployment, secret changes, billing changes or paid infrastructure.
- No historical SQLite data is modified or deleted.
- Stacked on #968, #967 and the lease-fenced foundation #952.

## Verification fixture stabilization

The existing main quality workflow also exposed two time-bound test fixtures whose fixed timestamps had expired at the current test date:
- The personal assurance record inherited a due date at midnight on the current day, making it overdue by the time CI ran. Its fixture now uses a future due date so the test continues to assert one deliberately overdue record.
- The video pricing fixture expired at midnight on the current day, so otherwise-valid cost-estimate and multi-shot quote tests correctly returned unavailable. The fixture expiry is extended to 2027-01-01; production pricing validation remains unchanged and continues to reject expired schedules.
