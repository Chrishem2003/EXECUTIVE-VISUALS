# Durable Supabase workflow definitions — 2026-11-30

## Decision

Use the existing `executive_visuals.workflows` table in the isolated Executive Visuals Supabase staging project as the durable source of truth for workflow definitions. Do not create a second workflow-definition store in Neon. Neon owns execution runs, node checkpoints, leases and queue state; Supabase owns authenticated project identity, membership, workspace documents, creative artifacts and editable workflow definitions.

## Verified staging database facts

Read-only inspection of the connected staging project confirmed:

- PostgreSQL 17 is healthy.
- `executive_visuals.workflows` already exists with UUID identity, owner, optional project, name, revision, JSON graph, SHA-256 graph hash and timestamps.
- RLS is enabled on workflows, projects and project_members.
- Workflow policies allow owner/member reads and owner/editor writes.
- `service_role` has schema usage and SELECT/INSERT/UPDATE/DELETE on the workflow table.
- `anon` has no SELECT grant.
- The `executive_visuals` schema is already exposed to PostgREST by the existing migration.
- The staging workflow table reported zero rows at inspection time.

No Supabase migration was applied and no database records were changed during this implementation.

## Implementation

- Add `server/cloud-workflows.mjs`, a server-only PostgREST repository using the `executive_visuals` schema profile and existing server credential resolver.
- Create, read, list and update use the existing workflow table.
- Project access is checked through the verified cloud project repository; personal workflows remain owner-only.
- Updates use optimistic revision checks.
- Graph hashes are recomputed and verified before writes.
- Duplicate workflow IDs are idempotent only when owner, project, name, revision and graph content match.
- Health reports durable workflow-definition readiness separately from local SQLite and Neon execution readiness.

## Activation and safety

The feature is opt-in through `CLOUD_WORKFLOWS_POSTGRES_ENABLED=true`. It requires `CLOUD_PROJECTS_POSTGRES_ENABLED=true`, Supabase authentication, the existing Supabase URL and a server-only Supabase key. The example environment keeps the new flag false.

When enabled, the workflow catalogue and definition endpoints use Supabase. The workflow run endpoint refuses to create a SQLite execution for a Supabase-backed definition. It requires the separate Neon workflow dispatch flag, which still fails closed until Neon worker, executor, workspace/asset context and usage settlement readiness are complete.

Existing SQLite workflow definitions are not automatically imported. Their source database has not been verified as a recoverable backup, and automatic import would cross the previously agreed recovery boundary. No local SQLite rows are deleted or overwritten by this change.

## Remaining work

1. Validate the Supabase workflow repository through staging CI and the staging application health endpoint.
2. Decide on a separately reviewed, non-destructive import process only if a verified SQLite source becomes available.
3. Port workflow execution context, worker lifecycle, project assets, budget/credit reservation and usage settlement to the durable execution path.
4. Enable Neon dispatch only after the complete acceptance suite passes.
