# Batch 312 — gated core PostgreSQL API composition

## Scope

This change connects the existing core PostgreSQL project/workspace and workflow repositories to the authenticated HTTP server without changing the default database or migrating customer data.

When `CORE_POSTGRES_PROJECTS_ENABLED=false` (the default), server behavior is unchanged.

When explicitly enabled on an isolated staging service, the server:

- Requires `AUTH_MODE=supabase`.
- Requires a dedicated `CORE_POSTGRES_DATABASE_URL` using the Neon pooled hostname and `sslmode=require`.
- Bounds the connection pool to 1–10 connections (default 3).
- Verifies the core project and workspace tables exist before serving requests.
- Composes the existing project and workflow repositories with their authenticated API handlers.
- Exposes project, membership, workspace and workflow-definition routes under `/api/core-postgres/`.
- Keeps workflow-run admission disabled. The runtime API is created with `workflowExecutionEnabled=false` until worker lifecycle, RLS and financial acceptance pass.
- Closes the PostgreSQL pool during graceful shutdown.

## Safety boundaries

This is an additive API integration, not the application-wide SQLite cutover.

- Existing SQLite-backed routes remain unchanged.
- No data is copied, deleted or dual-written.
- No hosted migration is executed.
- No production environment variable is changed.
- No provider call, customer balance mutation or billing operation is enabled.
- A missing schema or invalid connection configuration fails startup when the feature flag is explicitly enabled; there is no silent SQLite fallback for the new API routes.

## Staging acceptance required before enabling

1. Provision the `executive_visuals_core` schema on the isolated Neon staging branch using the reviewed migration path.
2. Verify all expected tables, indexes, functions, grants and RLS policies using the real application role.
3. Configure `CORE_POSTGRES_DATABASE_URL` only on the existing staging service.
4. Test owner/editor/reviewer/viewer permissions and cross-tenant denial.
5. Test project/workspace create, read, update, optimistic revision conflicts and restart persistence.
6. Test pool exhaustion, database unavailability and graceful shutdown.
7. Compare SQLite and PostgreSQL inventories and checksums before any cutover decision.
8. Keep the workflow run admission gate disabled until durable worker leases, retry fencing, financial reserve/settlement/refund idempotency and private asset isolation all pass.

## Routes

- `GET/POST /api/core-postgres/projects`
- `GET/POST /api/core-postgres/projects/:projectId/members`
- `PATCH/DELETE /api/core-postgres/projects/:projectId/members/:memberId`
- `GET/PUT /api/core-postgres/projects/:projectId/workspace`
- Workflow definition and run inspection routes implemented by the core runtime API. Run admission remains fail-closed.

## Verification

Run the existing core repository/API unit tests, the server test suite, typecheck and production build. This PR must remain staging-only until live acceptance is recorded.
