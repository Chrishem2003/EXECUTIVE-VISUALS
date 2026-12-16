# Batch 462 — prevent legacy SQLite timeline writes during PostgreSQL runtime

## Problem

The PostgreSQL runtime exposes a tenant-scoped project timeline API, while the legacy `/api/timelines` handlers still read and write the local SQLite `timelines` table. Enabling the core PostgreSQL project runtime without a corresponding guard permits split-brain persistence: project/workflow metadata can be stored in PostgreSQL while timeline documents continue to be written to ephemeral local SQLite.

## Change

- Add a dedicated, feature-gated route classifier for the legacy timeline collection, item and OTIO export endpoints.
- When `CORE_POSTGRES_PROJECTS_ENABLED=true`, reject those legacy routes with an explicit 503 and stable error code `CORE_POSTGRES_TIMELINE_PERSISTENCE_NOT_READY`.
- Keep PostgreSQL project timeline routes unaffected.
- Keep existing behavior unchanged when the PostgreSQL runtime flag is off.
- Cover collection, item, OTIO, unrelated paths and malformed paths with contract tests.

## Release boundary

This does not enable the PostgreSQL runtime, migrate data, restart services or deploy anything. The error remains intentional until the customer-facing timeline UI is routed through the PostgreSQL API and authenticated staging acceptance proves persistence, revision conflict handling, tenant isolation and export parity.

The mainline workflow executor remains SQLite-backed; this batch closes one additional split-brain route but does not claim application-wide PostgreSQL cutover or public release readiness.
