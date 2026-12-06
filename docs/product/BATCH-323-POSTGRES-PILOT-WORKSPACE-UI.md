# Batch 323 — Isolated PostgreSQL pilot workspace UI

## Customer / acceptance outcome

The Cloud Projects workspace now surfaces an isolated PostgreSQL pilot only when the server explicitly reports `CORE_POSTGRES_PROJECTS_ENABLED=true`. This creates a real browser path to validate the Batch 322 authenticated API without redirecting existing production project operations away from SQLite.

## Pilot workflow

- Read the non-secret `corePostgresProjects.enabled` readiness flag from `/api/health`.
- List and create test projects through `/api/core-postgres/projects`.
- Read and save a JSON workspace document through the project workspace endpoint.
- Use the returned revision for optimistic concurrency; a stale write displays a reload-required conflict.
- Reload the latest committed document from PostgreSQL.
- Keep the existing SQLite project, media, timeline, campaign, workflow and generation APIs unchanged.

## Safety boundary

The panel is hidden unless the server feature flag is enabled. The server still requires Supabase-authenticated sessions, encrypted server-side sessions and the TLS pooled Neon endpoint before it will start. The panel explicitly labels the data as isolated staging-only and warns that the pilot does not yet run media, timelines, campaigns or generation jobs. No existing production projects are copied or redirected.

No Render environment variables, hosted database, Neon branch, bucket, production deployment, paid infrastructure or provider execution were changed.

## Verification

- `npm run verify:core-postgres-pilot-ui`
- `npm run verify:core-postgres-project-repository`
- `npm run verify:core-postgres-api-syntax`
- Full TypeScript, build and product verification.

## Remaining acceptance

Enable the feature only on the canonical staging service after reviewing its existing Supabase auth and Neon pooled connection configuration. Then run authenticated browser checks for project creation, workspace save/reload, stale revision conflict, owner/editor/viewer access, cross-tenant denial and persistence after service restart. Keep the existing customer project UI on SQLite until every dependent repository and deterministic migration/import has passed acceptance.
