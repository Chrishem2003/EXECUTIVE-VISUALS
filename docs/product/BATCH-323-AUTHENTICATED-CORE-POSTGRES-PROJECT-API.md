# Batch 323 — Authenticated PostgreSQL project/workspace API

## Customer capability

The isolated PostgreSQL project repository now has a server API surface that can be enabled independently after staging acceptance. It supports listing and creating projects, and reading and saving project workspace documents.

## Routes

- `GET /api/core-postgres/projects`
- `POST /api/core-postgres/projects`
- `GET /api/core-postgres/projects/:projectId/workspace`
- `PUT /api/core-postgres/projects/:projectId/workspace`

## Security

- Every route uses the existing authenticated server session; actor IDs are never accepted from request bodies.
- The feature requires Supabase-authenticated browser sessions and the encrypted server-side session store.
- Each request provisions/refreshes the verified actor's identity inside a PostgreSQL transaction before project access.
- The repository sets the RLS actor context transaction-locally on every operation.
- The API uses parameterized repository methods and returns 404 for inaccessible project IDs.
- Workspace saves preserve optimistic revision checks and return HTTP 409 on stale writes.
- Existing CSRF same-origin enforcement and API rate limiting apply to mutations.

## Enablement gate

The routes are disabled unless `CORE_POSTGRES_PROJECTS_ENABLED=true` is explicitly configured. Enabling also requires `AUTH_MODE=supabase`, `SUPABASE_SESSION_ENCRYPTION_KEY`, and a dedicated TLS Neon pooled endpoint in `CORE_POSTGRES_DATABASE_URL`. This connection must use a separately provisioned non-owner, non-`BYPASSRLS` runtime role with only the required `executive_visuals_core` grants; do not reuse the existing workflow API login or a schema-owner credential. The pool is closed during graceful shutdown. The feature flag remains false by default.

No hosted Neon branch, Render environment variable, SQLite file, user data or production deployment was changed. The current application continues to use SQLite for its existing routes. These endpoints are an isolated opt-in vertical slice, not a database cutover and not yet the customer-facing project UI.

## Verification

- `npm run verify:core-postgres-project-repository` — repository + API behavior tests
- `npm run verify:core-postgres-api-syntax` — server and handler syntax checks
- Both commands are included in `verify:product`.

## Remaining before staging activation

1. Provision a dedicated least-privilege Neon runtime role with the tested RLS grants.
2. Configure only the canonical staging service after exact connection and cost review.
3. Run authenticated browser acceptance with owner/editor/reviewer/viewer and cross-tenant users.
4. Connect the frontend project/workspace UI behind the same feature flag.
5. Complete deterministic SQLite export/import and row/hash parity before any data cutover.
