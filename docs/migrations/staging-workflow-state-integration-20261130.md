# Staging workflow-state integration batch — 2026-11-30

## Scope

This batch carries the lease-fenced workflow transition primitives into the clean PostgreSQL staging integration branch. It is a source-controlled implementation step, not a runtime cutover.

## Added

- A server-only Supabase/PostgREST adapter for run and node transitions.
- Strict UUID, worker identity, status, attempt and JSON-object validation before network access.
- Bounded request timeout and stable, redacted error codes.
- Additive SQL functions for lease-verified run and node transitions.
- Atomic workflow/job event writes.
- Terminal run finalization clears the active lease and finalizes the queue job in the same transaction.
- A focused Node test suite and path-scoped GitHub Actions workflow.

## Required runtime integration still outstanding

The current workflow executor is synchronous-SQLite-oriented. This adapter only persists state transitions; it does not provide workflow creation, snapshot loading, node listing, workspace/timeline reads, asset authorization, model-usage writes, approval resolution or cancellation reads. It must not be wired into the executor by replacing only its save calls.

The next implementation must define one asynchronous repository covering the complete lifecycle and convert the executor and API routes as a coherent unit. All transitions must receive the exact job ID, worker ID and per-attempt lease token from the durable queue claim.

## Safety

- Branch is stacked on the clean PostgreSQL staging foundation.
- Migration is source-only and has not been applied to Supabase.
- No Render variables, deployment, restart, service or database state changed.
- No production resource, customer data, provider credential or paid resource touched.
- No PR merge or feature-flag activation performed.

## Acceptance still required

1. Apply the additive migration to disposable PostgreSQL and verify SQL behavior, privileges and atomicity.
2. Integrate full workflow repository and async executor.
3. Verify approval, cancellation, retries, recovery and worker death.
4. Verify tenant isolation and private asset publication.
5. Run exact-head CI and canonical staging acceptance before any activation decision.

## Canonical staging schema compatibility inspection

A read-only inspection of the existing Supabase staging catalog confirmed that the transition RPCs' referenced columns exist:

- `jobs`: `id`, `owner_id`, `job_type`, `status`, `input`, `lease_owner`, `lease_token`, `lease_expires_at`, `lease_heartbeat_at`, `progress`, `output`, `error`, `updated_at`, `completed_at`.
- `workflow_runs`: `id`, `job_id`, `owner_id`, `status`, `error`, `updated_at`, `completed_at`.
- `workflow_node_runs`: `run_id`, `node_id`, `status`, `attempt`, `input`, `output`, `error`, `started_at`, `completed_at`.
- `job_events`: `job_id`, `owner_id`, `event_type`, `event_data`, `created_at`.

This was catalog-only inspection. The migration has not been applied and no rows were inserted, updated or deleted. The disposable PostgreSQL CI job is intended to exercise the SQL semantics independently before any canonical staging application.
