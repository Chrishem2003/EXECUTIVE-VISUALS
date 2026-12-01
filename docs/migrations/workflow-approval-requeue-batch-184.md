# Batch 184 — Durable human approval and atomic workflow requeue

## Delivered

Adds `executive_visuals.approve_workflow_node_v1` and a server-side RPC client.

A project owner or editor (or the owner of a personal workflow) can approve a workflow node waiting in `awaiting_approval`. The approval receipt, node transition, workflow transition, queue reactivation and event records commit in one PostgreSQL transaction.

## Transaction guarantees

- Locks the run, queue job and approval node before changing state.
- Requires the run and node to both be in `awaiting_approval`.
- Requires a matching `workflow.execute` job with the same owner and project.
- Authorizes personal workflows only for their owner.
- Authorizes project workflows only for the project owner or an active project editor; rejects viewers/reviewers and archived projects.
- Completes the approval node with a structured receipt containing actor, request ID and approval timestamp.
- Moves the workflow run back to `queued`.
- Moves the existing durable queue job back to `queued` and clears lease owner, token, expiry and heartbeat in the same transaction.
- Appends exactly one approval event and one requeue event.
- Serializes concurrent retries with a transaction-scoped advisory lock.
- Replays the same actor/request/run/node combination without duplicate events.
- Rejects reuse of the same actor/request ID for a different run or node.
- Restricts RPC execution to `service_role`; the application server must derive actor identity from its authenticated session, never from an untrusted client-supplied owner field.

## Verification

```sh
npm run verify:cloud-workflow-approval
```

The dedicated Node tests cover RPC request construction, modern Supabase secret-key headers, identity validation, authorization/idempotency/database error mapping, malformed and oversized responses, timeout handling and migration assertions.

The disposable PostgreSQL integration script applies the migration after the lease-fenced and cancellation migrations. It verifies project viewer denial, editor approval, replay, request-ID conflict, the approval receipt, queue reactivation, lease invalidation and stale-worker rejection.

The feature is not called verified until the current GitHub Actions run passes the real PostgreSQL integration and all relevant quality jobs.

## Integration boundary

This batch adds the durable approval/requeue primitive and server-side RPC client. It does not yet replace the SQLite-backed approval HTTP route or executor. The route must obtain actor identity from the authenticated server session before calling this repository. The API/executor cutover, blocked cloud-job resumption, worker notification, asset/usage accounting and historical source recovery remain open under issue #953.

The current executor still has SQLite-backed run/node, workspace, asset and model-usage operations. Do not enable this RPC in the active workflow path until the complete repository cutover uses one source of truth; do not dual-write.

## Safety

- Migration is committed but not applied to staging or production.
- No live Supabase calls from unit tests.
- No deployment, secret changes, billing changes or paid infrastructure.
- No historical SQLite data is modified or deleted.
- Stacked on Batch 183 (#969), Batch 182 (#968), and the lease-fenced foundation (#952).
