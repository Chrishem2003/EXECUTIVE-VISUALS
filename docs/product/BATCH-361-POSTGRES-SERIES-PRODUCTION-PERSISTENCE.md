# Batch 361 — PostgreSQL-backed Series Producer plans

## Customer capability

Series Producer can now save and reload a complete editable series plan through the isolated authenticated PostgreSQL project API. The plan is stored inside the existing project workspace document under `seriesProductionPlans[seriesId]`, preserving other workspace content and other series.

## API

- `GET /api/core-postgres/projects/:projectId/series/:seriesId`
- `PUT /api/core-postgres/projects/:projectId/series/:seriesId`

The PUT body contains `plan` and a required `expectedRevision` from the latest workspace read. Writes use the existing workspace compare-and-swap revision, so concurrent edits receive HTTP 409 instead of silently overwriting each other.

## Validation and security

- Actor identity is derived from the verified Supabase server session.
- Project access is checked before reading or writing.
- Existing PostgreSQL row-level security governs workspace reads and writes.
- Viewers can read but cannot save; cross-tenant project IDs return 404.
- Plan ID must match the route, schema version must be supported, and season/episode/scene/shot counts and serialized size are bounded.
- Unrelated workspace fields and other series plans are preserved.
- No SQLite series records are changed and no database migration is required.

## Verification

- API unit tests cover save/read, workspace preservation, stale revision conflicts, missing projects, malformed plans, unauthenticated requests and unsupported methods.
- The disposable PostgreSQL repository integration test now exercises real owner save, viewer read-only access, cross-tenant denial and persistence after closing and reopening the PostgreSQL pool.
- The endpoint is included in server routing and product verification.

## Release boundary

The route remains behind the existing `CORE_POSTGRES_PROJECTS_ENABLED` feature gate. It does not switch existing Series Producer screens from SQLite, enable hosted staging, copy customer data, or authorize production cutover. The next integration step is to connect the Series Producer UI and the OTIO conform authoritative loader to this same PostgreSQL source of record, then complete authenticated staging browser acceptance.
