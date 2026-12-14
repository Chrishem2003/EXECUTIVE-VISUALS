# Batch 301 — Atomic PostgreSQL workflow state, audit and cancellation

This integration batch ports the lease-fenced PostgreSQL workflow state RPCs, tenant-scoped workflow audit history and atomic cancellation primitive onto the canonical staging integration line.

## Delivered
- Run and node state transitions require the active job lease owner, token and unexpired lease.
- State transitions and job events commit in one PostgreSQL transaction.
- Terminal workflow completion atomically finalizes the queue job and clears its lease.
- Workflow audit history resolves the parent run/job before reading bounded owner-scoped events.
- Cancellation atomically terminalizes the run, skips unfinished nodes, cancels the queue job, invalidates its lease and records idempotent audit events.
- Project cancellation distinguishes owner/editor from viewer; personal cancellation is owner-only.

## Verification
The dedicated CI job boots disposable PostgreSQL 16, applies the three migrations, and runs real SQL integration assertions for state transitions, stale leases, terminal fencing, permissions, idempotent cancellation and audit event counts. Mocked HTTP repository tests cover authorization, validation, response bounds, timeouts and credential redaction.

## Integration boundary
These are durable PostgreSQL repository/RPC primitives. The active HTTP workflow routes and executor remain SQLite-coupled until the complete async route, approval/requeue, worker recovery, asset and credit accounting cutover is integrated. This batch does not dual-write, migrate historical customer data, activate the runtime, or deploy a worker.

## Safety
- Migrations are added to source control only; CI applies them only to disposable PostgreSQL.
- No live Supabase migration, customer data write, provider execution, billing activation or production deployment.
- No new paid infrastructure or credentials.
