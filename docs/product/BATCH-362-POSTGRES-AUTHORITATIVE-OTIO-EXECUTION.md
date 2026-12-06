# Batch 362 — PostgreSQL-backed authoritative OTIO conform execution

## Customer capability

The approved season OTIO conform workflow now has its trusted source and HTTP execution adapters connected to the same PostgreSQL workspace persistence introduced in Batch 361.

## Implementation

- Adds actor-scoped `getProjectAccessRole` to the PostgreSQL repository.
- Adds a trusted dependency adapter that reloads `seriesProductionPlans[seriesId]` from the authenticated project's PostgreSQL workspace and verifies the requested season exists.
- Restricts conform application to project owners and editors; reviewers and viewers cannot apply timeline changes.
- Adds authenticated endpoints:
  - `POST /api/core-postgres/projects/:projectId/series/:seriesId/seasons/:seasonId/otio-conform/apply`
  - `GET /api/core-postgres/projects/:projectId/series/:seriesId/seasons/:seasonId/otio-conform/revisions`
- Wires the revision store, approval store, trusted loader, authorization adapter, execution service and API into the server only when the existing PostgreSQL feature gate is enabled.
- Keeps imported OTIO untrusted: the service rebuilds the authoritative assembly, reconciles the import, regenerates the plan, checks the approval fingerprint/action set and persists through the atomic revision ledger.
- Adds safe HTTP error mapping and replay status behavior.

## Verification

- Unit tests cover trusted source loading, missing season rejection, owner/editor authorization, viewer/reviewer denial, unauthenticated requests, missing projects, stale approvals and revision history.
- Adds a disposable PostgreSQL end-to-end test covering plan persistence → approval creation → authoritative source reload → approved OTIO apply → immutable revision history → exact idempotent replay.
- The integration test uses the existing CI-only PostgreSQL database and is included in `verify:core-postgres-season-otio-approvals`.
- The PostgreSQL repository integration test also verifies access-role values under RLS.

## Safety and remaining boundary

The route remains behind `CORE_POSTGRES_PROJECTS_ENABLED`, which remains false by default. No hosted migration, Render environment update, SQLite copy, staging/production deployment, provider call, credit reservation or publication was performed.

The UI still needs to call these feature-gated PostgreSQL endpoints rather than its existing SQLite route. Hosted staging browser acceptance and SQLite export/import parity remain required before database cutover.
