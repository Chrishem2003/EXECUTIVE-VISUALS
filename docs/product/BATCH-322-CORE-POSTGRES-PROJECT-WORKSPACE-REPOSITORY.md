# Batch 322 — Async PostgreSQL project/workspace repository

## Customer capability

This is the first repository-level vertical slice built on the core schema and tenant RLS migrations. It implements project listing/creation/lookup and workspace-document read/save through a PostgreSQL pool, using transaction-local actor context on every operation.

## Implementation

- `withCorePostgresActorTransaction(pool, actorId, callback)` obtains one client, begins a transaction, sets `app.current_user_id` with `set_config(..., true)`, executes all work on that client, commits/rolls back and releases it.
- Project repository methods are parameterized and RLS-scoped: `listProjects`, `getProject`, `createProject`, `readWorkspaceDocument`, and `saveWorkspaceDocument`.
- Workspace writes support optimistic revision checks; stale revisions return a typed conflict rather than overwriting a newer edit.
- Permission denials return a typed error. Cross-tenant reads are filtered by RLS and return no project/document.
- JSON settings/documents are serialized and parsed at the repository boundary.

## CI integration

The disposable PostgreSQL 17 job now provisions a temporary non-owner, non-BYPASSRLS login role, then runs the repository integration test against the same ephemeral database. It verifies:
- owner can create/list a project and save workspace documents;
- editor can save project documents;
- viewer cannot write;
- a different tenant cannot read or write the owner's project/document;
- stale workspace revisions are rejected;
- the transaction-local actor setting does not leak after commit;
- a fresh pool/process can read the committed project and workspace document after the original pool is closed.

The test-only role password exists only in the ephemeral CI service container and is not a repository secret or hosted credential.

## Explicit limitations

This repository is not wired into the current synchronous SQLite route handlers yet. No runtime feature flag is enabled, no hosted Neon connection is made, no SQLite data is copied, and no staging or production database is modified. The next batch must integrate the async repository with authenticated API routes and a separate worker role, then run authenticated browser acceptance against isolated staging.

The RLS transaction context is trusted-server context: actor IDs must be derived from verified Supabase sessions, never accepted from client request bodies. The app connection role must remain a separate non-owner role without BYPASSRLS.
