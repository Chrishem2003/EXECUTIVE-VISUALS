# Durable workflow execution on Neon — Batch 11/12 foundation

## Architecture correction

The application database (Supabase) owns authenticated users, project identity/membership and editable workflow definitions. The isolated Neon execution database owns the queue, immutable run snapshots, node checkpoints, lease-fenced state transitions and financial execution records.

A PostgreSQL transaction cannot atomically update Supabase and Neon. Therefore workflow execution creation is performed as one Neon transaction: the immutable graph snapshot, run row, initial node checkpoints, queue job and job event are created together. The API must first validate the authenticated user's canonical Supabase project access, then submit the validated snapshot to this Neon repository. No cross-database transaction is claimed.

## Added

- Neon `workflow_runs` and `workflow_node_runs` tables beside the actual Neon queue, with immutable snapshot and original node order.
- Atomic `create_workflow_execution_v1` RPC, which invokes the existing idempotent queue enqueue RPC and persists the immutable snapshot, node checkpoints and event in the same transaction.
- Owner-scoped execution read RPC.
- Run and node state RPCs that verify the active Neon queue lease owner, per-attempt lease token and unexpired lease while holding row locks.
- Server repository with strict IDs, hashes, JSON object limits, unique node IDs, bounded attempts and fail-closed receipts.
- Unit/contract tests and migration security assertions.

## Important runtime boundary

This batch does NOT yet switch `server/workflow-executor.mjs` or the `/api/workflows` routes. That executor synchronously reads and writes SQLite across workspace documents, assets, model usage, remote usage reservations, local media execution and timeline services. A repository-only swap would break those dependencies and could split financial accounting from job execution.

The next batch must port the execution context and node adapters to async cloud interfaces, beginning with durable workspace and asset reads, then API route integration, worker composition, approval authorization/resume wiring, usage/cost recording and media output publication. Only after that coherent port can the API/worker route be switched behind a staging-only flag.

## Verification and safety

- Migration is source-controlled only; it has not been applied to the canonical Neon staging branch.
- No staging or production environment variables changed.
- No Render deployment/restart or provider call was performed.
- No SQLite source was read, recovered, overwritten or deleted.
- No paid resources created.
- No PR merged.

The Neon migration CI workflow applies numbered migrations to disposable PostgreSQL 17/18 databases from an empty database. Exact-head CI must pass before this batch is considered accepted.
