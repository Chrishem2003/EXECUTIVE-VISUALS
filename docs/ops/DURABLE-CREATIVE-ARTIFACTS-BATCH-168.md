# Batch 168 — Durable creative artifacts and private media readiness

## Staging database work

Added and applied `20261129161000_creative_project_artifacts_postgres.sql` to the isolated Executive Visuals staging Supabase project.

The migration creates an append-only, revisioned `executive_visuals.creative_project_artifacts` table and the `append_creative_project_artifact` RPC.

### Database protections

- Project-scoped foreign key and revision uniqueness.
- Only `creative_direction` and `storyboard` artifact types.
- SHA-256-shaped input/content hashes and bounded JSON payload sizes.
- Row locking on the project before revision allocation.
- Only the project owner or an editor may append.
- RLS enabled; browser roles have no table read/write access.
- The server role can read records and execute the append RPC, but cannot directly insert, update, delete or truncate.
- Update/delete trigger makes artifact history immutable.

### Staging acceptance probe

A transaction-only synthetic probe verified:
- Owner append accepted.
- Editor append accepted.
- Non-editor append rejected.
- Update and delete rejected.
- Two sequential storyboard appends allocated revisions 1 and 2.
- Transaction rollback left zero test users, projects or artifacts persisted.

The migration is additive and staging-only.

## Private storage state

- Supabase `executive-visuals-media` bucket exists and is private, with a 50 MB per-object limit.
- Neon `executive-visuals-media` object-storage bucket exists and is private.
- The application is configured to use Neon as the cloud media storage provider.
- The cloud media API remains disabled until the correct staging Supabase server key is installed and readiness checks pass.
- The worker job API and remote video execution remain disabled.

A real S3 PUT/GET round-trip and authenticated cross-tenant upload/download test are still outstanding. The available execution environment could obtain a short-lived upload signature but could not perform the network PUT; no test object was created.

## Current persistence limitation

The application health endpoint still reports the core runtime database as SQLite. The new Postgres artifact store is not active until `CREATIVE_ARTIFACTS_POSTGRES_ENABLED=true` is safely enabled after server-key verification. If the flag is set without valid configuration, the server now fails closed to SQLite and reports a readiness blocker instead of crashing. The cloud timeline/media API also remains behind `CLOUD_TIMELINE_API_ENABLED`.

Do not enable either flag until the staging server key has been added directly to Render and the live readiness endpoint confirms Supabase access.

## Safety

- No production database changed.
- No paid infrastructure created.
- No customer media uploaded.
- No AI generation, provider billing or remote worker execution enabled.
