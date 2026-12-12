# Batch 446 — PostgreSQL Series Producer and OTIO conform persistence

## Purpose

Port the durable Series Producer / OpenTimelineIO conform implementation onto the canonical PostgreSQL integration branch without merging the divergent 297-commit Series Producer branch wholesale.

## Runtime surface

- `GET/POST /api/core-postgres/projects` and the project workspace API remain the authoritative project/workspace repository.
- `GET/POST /api/core-postgres/projects/:projectId/series` stores and reads the authoritative Series Producer plan in the PostgreSQL project workspace.
- `GET/POST/PUT /api/core-postgres/projects/:projectId/timelines` stores and reads project timelines in PostgreSQL.
- `GET/POST /api/core-postgres/projects/:projectId/season-otio-approvals` creates and lists durable approvals.
- `GET /api/core-postgres/projects/:projectId/season-otio-approvals/:approvalId` reads an approval.
- `POST /api/core-postgres/projects/:projectId/season-otio-approvals/:approvalId/revoke` revokes an unused approval.
- `POST /api/core-postgres/projects/:projectId/series/:seriesId/seasons/:seasonId/otio-conform/apply` applies an explicitly approved conform.
- `GET /api/core-postgres/projects/:projectId/series/:seriesId/seasons/:seasonId/otio-conform/revisions` lists immutable conform revisions.

The execution service reloads the authoritative series plan from the tenant-scoped PostgreSQL workspace, checks the approved source revision and plan fingerprint, verifies the exact approved action IDs, and writes a checksummed append-only OTIO revision. It does not mutate the imported source timeline.

## Migration sequence

The canonical integration branch already uses migrations `0003-core-runtime-persistence.sql` and `0004-core-worker-leases.sql`. This batch therefore assigns OTIO approvals and revisions to:

- `0005-season-otio-conform-approvals.sql`
- `0006-season-otio-conform-revisions.sql`

Both migrations are additive and replayed twice in disposable PostgreSQL CI. The revision table is append-only and tenant-scoped by RLS.

## Verification

`npm run verify:core-postgres-season-otio` covers API contracts, project/timeline persistence, approval/revision stores, immutable schema, concurrency, stale-parent conflicts, idempotent replay, role boundaries and tenant isolation. The disposable PostgreSQL CI lane applies migrations 0005 and 0006 twice before running the integration suite.

## Safety

- No hosted migration was applied.
- No staging or production database was modified.
- No provider job, credit reservation, media import, render or publication is performed by OTIO conform application.
- No production deploy, merge, billing switch or provider-spend switch is part of this batch.
- This backend/API batch does not claim browser acceptance. The customer-facing Series Producer review workspace must be wired and exercised against the same PostgreSQL project before release.
