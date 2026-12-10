# Batch 544 — verified OTIO review snapshot endpoint

## Purpose

Expose the revision store's existing full-history integrity verification to the authenticated Series Producer review client. A metadata-only history list and a direct revision fetch are useful, but neither tells the client whether the complete parent chain is intact before it displays the latest conform as authoritative.

## Endpoint

`GET /api/core-postgres/projects/:projectId/series/:seriesId/seasons/:seasonId/otio-conform/revisions/latest-verified`

The endpoint:

- Uses the authenticated Supabase actor and project-scoped PostgreSQL repository.
- Calls the existing `getLatestVerified` store operation, which locks the revision scope, applies the existing bounded count/size limits, verifies sequential revision numbers, parent links, tenant/series/season scope and every immutable snapshot checksum.
- Returns the integrity report and latest verified persisted OTIO snapshot.
- Returns `revision: null` with a valid zero-revision integrity report for an empty history; it never fabricates a revision.
- Fails closed with HTTP 409 when history exceeds the bounded verification/recovery limits.
- Does not change approvals, timeline rows, storage, billing, providers or any hosted database.

## Verification

Unit tests cover success, empty history, safe-limit failure, authenticated scope forwarding and the returned snapshot. The disposable PostgreSQL acceptance test also exercises the existing store method against a real persisted revision and compares the returned verified snapshot with the revision fetched by ID.

## Safety

Source, tests and documentation only. No hosted migration, staging database write, deployment, provider call, storage write, production change, merge or deletion.
