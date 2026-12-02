# Batch 239 — Single-source Neon workflow API reads and approvals

## Problem found

The workflow-create endpoint already dispatches immutable execution snapshots to Neon when `NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED=true`. However, the corresponding API read and approval paths still queried local SQLite first:

- Workflow history merged Neon results with local SQLite `workflow_runs`.
- Run detail looked in SQLite before attempting a Neon read.
- Approval required a local SQLite `workflow_runs` row before it could reach the durable Neon approval application. A Neon-only run therefore could not complete the normal approval lifecycle.

This was a dual-source correctness defect, not a missing UI feature.

## Implemented

- Add a small HTTP adapter around the existing Neon workflow execution application for list, detail and approval operations.
- When the Neon execution flag is enabled, list history reads only from Neon. The SQLite/Neon merge is removed.
- When enabled, run detail reads only from Neon and returns the durable queue job receipt plus node checkpoints.
- When enabled, approval loads the execution from Neon and resumes it through the durable application. It does not require a local SQLite run row.
- Require the verified Supabase workflow-definition and project-membership repositories before dispatch, history or approval can use the Neon execution path.
- If the durable application or project context is unavailable, return a safe 503 response and do not fall back to SQLite.
- Keep the legacy SQLite path available only while the Neon execution feature flag is false.
- Preserve the explicit block for `video.generate` approval until a durable Neon quote/credit reservation/settlement transaction is connected.

## Verification

New tests cover:

- Owner-scoped Neon list mapping.
- Neon-only run detail, including job ID and node checkpoint mapping.
- Durable not-found and unavailable responses.
- Approval through the durable application using the immutable run's owner/project identity.
- No approval without an awaiting checkpoint.
- No video-generation approval through the generic step-approval path.
- Static route-order checks proving the Neon branches return before any local SQLite workflow-run query.

## Feature gates and remaining work

All flags remain disabled by default:

- `NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED=false`
- `NEON_STAGING_APPLICATION_DISPATCH_ENABLED=false`
- `NEON_WORKFLOW_WORKER_ENABLED=false`
- `NEON_WORKFLOW_WORKER_RELEASE_READY=false`

This batch does **not** complete the full issue #953 cutover. Still outstanding before any staging activation:

1. Durable cancellation that atomically updates the Neon job, run and pending node checkpoints.
2. Durable retry/recovery and lease-expiry reconciliation.
3. Workspace/timeline context reads and asset metadata/authorization parity for every node family.
4. Provider usage, customer credit reservation, actual cost settlement and refund/reversal in the same durable execution lifecycle.
5. API/worker integration acceptance against the isolated staging Neon branch after explicit migration approval.
6. Full end-to-end restore and tenant-isolation rehearsal.

## Safety

- Migrations 0015 and 0016 remain un-applied to the connected Neon staging branch.
- No live SQLite data, Neon rows, object storage, Render service, secret, paid resource or production deployment was changed.
- No worker or provider-generation flag was enabled.
- No PR was merged.
