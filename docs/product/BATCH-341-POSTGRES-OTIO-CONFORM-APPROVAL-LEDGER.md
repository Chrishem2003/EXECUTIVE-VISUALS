# Batch 341 — PostgreSQL season OTIO approval ledger

## Purpose

Provide a durable, tenant-scoped approval record for season OpenTimelineIO conform plans. A conform plan must not be treated as approved merely because a browser submitted an `approved: true` flag.

## Implemented

- Adds an additive PostgreSQL migration for `season_otio_conform_approvals`.
- Stores the complete plan snapshot, SHA-256 fingerprint, exact approved action IDs, source revision token, approver identity and idempotency key.
- Applies project RLS: owners and editors may approve; reviewers and viewers may read but cannot create approvals.
- Enforces immutable approval contents and one-way `approved` → `consumed` or `revoked` transitions.
- Adds authenticated project-scoped GET/POST, consume and revoke endpoints behind `CORE_POSTGRES_PROJECTS_ENABLED`.
- Records approval, consumption and revocation events in the project audit ledger.
- Adds PostgreSQL integration coverage for owner/editor permissions, reviewer denial, idempotent replay, one-time consumption, owner revocation and audit events.
- Extends the disposable PostgreSQL CI migration/RLS checks.

## Safety and deployment

This batch adds code and a migration only. It does not apply the migration to hosted Neon, enable `CORE_POSTGRES_PROJECTS_ENABLED`, alter Render configuration, copy user data, or deploy production. The API persists approval records; the server still must revalidate the current OTIO and source revision before invoking the detached-copy conform function. Durable approval is not itself permission to render, publish, import media or spend provider credits.
