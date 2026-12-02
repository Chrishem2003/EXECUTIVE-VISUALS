# Batch 182 — lease-safe Neon workflow cancellation

## Scope

Move workflow cancellation onto the same Neon execution ledger as the immutable run snapshot, node checkpoints and queue job. The API must never fall back to SQLite when the Neon execution flag is enabled.

## Implemented

- Add migration 0017 with an API-only, security-definer cancellation RPC and a per-run idempotency record.
- Lock in the same order as worker transitions (queue job, workflow run, node checkpoints) to avoid cancellation/worker deadlocks.
- Cancel queued jobs and approval-paused runs atomically: mark the queue job and run cancelled, clear lease/availability fields, skip pending/approval checkpoints and append job events in one transaction.
- For processing jobs, persist `cancel_requested_at`, record the request on the run, skip pending checkpoints and preserve the active lease. The worker acknowledges cancellation under its current lease before finalizing the job/run.
- Handle the queue-claimed/pre-start race: a processing job whose run is still queued can receive a cancellation request before the worker enters running state.
- Abort in-flight node adapters through their AbortSignal when the heartbeat observes cancellation. The worker lease-fences the active-node skipped checkpoint and run finalization.
- Add an owner/project-authorized application method, no-fallback HTTP adapter and rate-limited `POST /api/workflow-runs/:runId/cancel` route.
- Extend repository readiness so cancellation RPC presence and API/worker role separation are required before the durable workflow runtime is considered ready.
- Add repository/application/HTTP/worker regression tests and clean PostgreSQL integration coverage for queued cancellation, active-worker acknowledgement, idempotent replay, pending checkpoint skipping and API-only RPC grants.

## State semantics

| Current state | Cancellation behavior |
|---|---|
| Queued run + queued job | Atomically finalize as cancelled |
| Awaiting approval + blocked job | Atomically finalize as cancelled |
| Running run + processing job | Request cancellation; keep lease active until worker acknowledges |
| Processing job + queued run | Request cancellation before worker start; worker finalizes under lease |
| Completed, partial, failed or blocked run | Reject as terminal; no mutation |
| Repeated idempotency key | Return the existing cancellation outcome |

The active node is not marked skipped by the API while it may still be executing. The worker records that checkpoint as skipped only after it observes cancellation under its current lease. Pending and approval-waiting nodes are skipped atomically with the cancellation request.

## Verification requirements

- Run the complete clean Neon migration acceptance from an empty PostgreSQL database.
- Run the workflow execution PostgreSQL integration script with API and worker roles.
- Run exact-head quality, product verification, billing and financial integration suites.
- Do not apply migration 0017 to connected Neon staging until the owner separately approves the reviewed migration plan.

## Safety

- Migration 0017 is source-controlled only and has not been applied.
- All workflow flags remain disabled by default.
- No provider generation, customer credit mutation, private storage write, Render service change, paid infrastructure, production migration or deployment was performed.
- No PR was merged.
