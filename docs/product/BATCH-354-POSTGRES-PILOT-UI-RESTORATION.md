# Batch 354 — Restore the isolated PostgreSQL pilot workspace UI

## Gap closed

The PostgreSQL project repository, authenticated APIs, membership endpoints and feature-gated health status existed, but the corresponding browser workspace was missing from the integration branch. This caused the pilot UI contract tests to fail and left the isolated workspace unavailable in the user-facing application.

## Implemented

- Adds client state for the PostgreSQL pilot gate, project list, selected workspace, revision, document, member list and activity messages.
- Reads the explicit `corePostgresProjects.enabled` health gate; the pilot UI remains hidden unless the server enables it.
- Loads projects, workspace documents and membership from authenticated `/api/core-postgres/projects` endpoints.
- Adds isolated project creation and selection.
- Adds JSON workspace editing with explicit parsing, optimistic `expectedRevision` saves, 409 conflict handling and reload.
- Adds owner-controlled existing-account membership add, role update and removal controls.
- Clearly states that membership actions do not send email invitations or create accounts.
- Labels all pilot data as staging validation, separate from active production projects and existing legacy project routes.
- Adds responsive styles and restores the UI contract tests.

## Safety

- Legacy `/api/projects` routes remain unchanged.
- Pilot UI is hidden unless the server health gate is explicitly enabled.
- Authenticated APIs and database owner-only membership enforcement remain authoritative.
- Workspace saves use optimistic concurrency; stale edits are not silently overwritten.
- No production project migration, data copy, deployment, credential change or paid infrastructure change is performed by this UI.
