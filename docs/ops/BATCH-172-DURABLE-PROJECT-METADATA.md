# Batch 172 — durable owner project metadata

## Outcome

Adds an opt-in, durable Postgres source of truth for owner-owned project metadata while retaining SQLite as the compatibility mirror required by existing project-scoped application routes.

When enabled, owner project create, list, detail, update and archive operations use the existing `executive_visuals.projects` Postgres table. The mirror preserves the project UUID, revision, settings and timestamps. No new database migration is required; the existing core schema already defines the project table and its owner foreign key.

## Activation gate

The feature is deliberately disabled by default. Enable only on the isolated Executive Visuals staging service after the staging Supabase URL and matching server secret key have been verified:

```text
CLOUD_PROJECTS_POSTGRES_ENABLED=true
AUTH_MODE=supabase
SUPABASE_URL=<Executive Visuals staging project URL>
SUPABASE_SECRET_KEY=<matching server-only staging secret>
```

Never put the secret in browser variables, source control, logs or chat. If the feature is enabled without the required Supabase configuration, startup fails closed rather than silently using SQLite.

## Reconciliation rules

- Cloud project creation happens before the local SQLite mirror write. A retry with the same ID is idempotent.
- Existing local owner projects are backfilled to Postgres without changing their IDs or metadata.
- Projects missing from local SQLite are restored from the owner-scoped Postgres list.
- Project revisions and metadata must agree. Conflicts return `CLOUD_PROJECT_MIRROR_CONFLICT`; neither copy is overwritten automatically.
- Updates use optimistic revision checks and update Postgres before the local mirror.
- Archival is soft-delete only and retry-safe; project records and associated history are not physically deleted.
- Project reads and writes remain owner-scoped. Shared-project membership continues to use the existing local membership path in this batch; cloud membership mirroring is a separate acceptance gate.
- Health reports Postgres readiness separately from SQLite and creative-artifact persistence. A healthy project table does not imply that media, timeline, jobs, billing or every application table has migrated.

## Acceptance

Run:

```bash
npm run verify:project-mirror
npm run verify:server
npm run build
```

Then on staging, with the feature enabled:

1. Create a project and record its UUID.
2. Confirm the row exists in `executive_visuals.projects` with the correct owner ID.
3. Update its name/settings and verify the revision increments once.
4. Archive it and verify `archived_at` is set without deleting the row.
5. Restart/redeploy the staging service and confirm the owner project list restores the same UUID and metadata.
6. Confirm another tenant cannot read, update or archive the project.
7. Confirm shared-project membership behavior remains unchanged and is not represented as cloud-durable until its own migration is complete.

## Boundaries

This batch does not apply SQL, enable the environment flag, change production, provision infrastructure, migrate project assets, or claim that the complete application database is durable. The existing SQLite database remains the local operational store for other domains until their own migrations and restore tests pass.
