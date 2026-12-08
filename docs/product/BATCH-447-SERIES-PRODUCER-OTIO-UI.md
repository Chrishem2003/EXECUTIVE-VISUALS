# Batch 447 — Series Producer PostgreSQL pilot and OTIO review UI

## Customer-facing workflow

The Series Producer now exposes the feature-gated PostgreSQL pilot from the Cloud Projects workspace and connects it to the season editor workflow.

1. The client reads `/api/health` and displays the pilot only when `corePostgresProjects.enabled` is true.
2. The user creates or selects an isolated PostgreSQL project. The workspace panel displays revision, saved timelines and team membership.
3. Saving a series writes the complete plan to `/api/core-postgres/projects/:projectId/series/:seriesId` with optimistic workspace revision checks.
4. Creating an episode timeline writes to the PostgreSQL timeline API.
5. The user exports an edit assembly or OpenTimelineIO Clip.1/Clip.2 interchange document.
6. Importing an edited OTIO document first persists the active series plan to the selected PostgreSQL workspace, then reconciles the imported document against that authoritative plan.
7. The review UI shows matched/missing/unknown shots, frame-duration changes, reordering, gaps and blockers. It does not modify the imported source file.
8. The user may request durable approval, apply the approved conform, revoke an unused approval, or download/export the immutable revision.

## Security and execution boundaries

- Project creation and membership changes are restricted by the existing project RLS policies; only the owner can add, update or remove members.
- Editor/reviewer/viewer roles are persisted and audited. API authorization is enforced server-side, not by hiding UI controls.
- Approval and conform application require a valid authenticated PostgreSQL project and matching authoritative source revision/fingerprint.
- Applying a conform creates an append-only revision. It does not generate media, invoke providers, reserve credits, render, upload or publish.
- The isolated pilot remains disabled unless the authenticated health endpoint reports it enabled.

## Verification

- `server/tests/series-otio-ui-contract.test.mjs` checks the real application controls, server routes, feature gate and no-provider-side-effect execution boundary.
- `server/tests/series-season-production-pack.test.mjs` checks season export.
- Existing PostgreSQL integration tests cover project roles, tenant isolation, approvals, concurrent apply, stale-parent conflicts, immutable revisions and replay.
- CI runs the full product build and PostgreSQL 17 migration/acceptance lane.

## Release gate

A successful CI run is necessary but not sufficient. The isolated staging pilot must still pass authenticated browser acceptance with an actual staging project, role-specific accounts and a real OTIO round trip before the pilot is enabled for users. No hosted migration or production deployment is performed by this batch.
