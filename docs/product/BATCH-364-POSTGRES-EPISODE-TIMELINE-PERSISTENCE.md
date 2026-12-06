# Batch 364 — PostgreSQL-backed episode timeline persistence

## Customer capability

Series Producer can now create and persist an editable episode timeline structure in the same isolated PostgreSQL project workspace as its series plan. This works independently of the legacy cloud-media service, without writing a PostgreSQL project ID into the unrelated SQLite/cloud timeline API.

## API

- `GET /api/core-postgres/projects/:projectId/timelines` — list saved timeline documents.
- `GET /api/core-postgres/projects/:projectId/timelines/:timelineId` — read one timeline.
- `PUT /api/core-postgres/projects/:projectId/timelines/:timelineId` — create/update a timeline with `expectedWorkspaceRevision`.

Timeline writes use the shared workspace compare-and-swap revision and also increment the individual timeline revision. The API validates project and timeline identity, track/marker counts, and a 10 MiB serialized-size limit.

## UI integration

- Series Producer's Create editing timeline action now saves to PostgreSQL when the pilot flag is enabled.
- It first saves the series plan, then reads the latest workspace revision and stores the timeline skeleton.
- The PostgreSQL pilot workspace lists saved timeline documents and their revisions.
- Refreshing the workspace restores both series plans and timeline summaries.
- When the pilot flag is disabled, the legacy cloud timeline path remains unchanged.

## Verification

- Unit tests cover create/read/list/update, workspace and timeline revision increments, stale conflicts, project mismatch, invalid documents and size bounds.
- The real PostgreSQL repository integration test now verifies owner timeline writes, viewer reads, viewer write denial, cross-tenant 404 and persistence after pool restart.
- API syntax is included in the product verification gates.

## Deliberate boundary

This batch persists the editable timeline structure and markers; it does not yet persist media binaries, render outputs, or run provider jobs. Timeline editing/revision history, media ingestion and cloud rendering remain separately gated. The PostgreSQL feature flag stays off by default, and no hosted migration, staging activation or production cutover was performed.
