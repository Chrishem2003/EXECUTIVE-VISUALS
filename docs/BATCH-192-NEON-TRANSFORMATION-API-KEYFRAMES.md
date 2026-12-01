# Batch 192 — Neon transformation API and durable keyframes

## Implemented

This batch connects the Neon transformation plan/task repository to the authenticated application API, and persists timestamped keyframes in the durable plan record.

### Durable schema and repository
- Adds source-controlled migration `0020_transformation_keyframes_api_lifecycle.sql`.
- Adds a JSONB keyframe column with a five-keyframe limit.
- Adds `create_video_transformation_plan_v2`, validating normalized timestamps, strict ordering, image asset type, owner/project scope and keyframe/reference exclusivity.
- Extends tenant-scoped plan reads and approvals to return keyframes.
- Adds bounded tenant-scoped plan listing (latest 100).
- Updates repository readiness to require the v2 create function and list function.
- Includes keyframes in request normalization and immutable request hashes.

### Authenticated API
Adds routes under `/api/neon-staging/transformations`:
- `POST` — create a non-executing draft with an idempotency key.
- `GET?projectId=...` — list the authenticated project's plans.
- `GET /:planId?projectId=...` — read a tenant-scoped plan.
- `POST /:planId/approve` — approve an estimate and budget ceiling.
- `POST /:planId/submit` — enqueue an approved plan as `video.transform`.

The application boundary verifies project write/read/approval permissions. The Neon runtime rechecks submission authorization and worker readiness before queueing. The API never calls a provider.

### Keyframe semantics
The API stores normalized timestamps from 0 to 1. The Aleph 2.0 compiler converts those normalized positions to provider timestamps in seconds using the server-probed source duration. Keyframes are included in the durable request hash and remain attached to the plan through approval and worker execution.

### Tests
```sh
npm run verify:transformations
node --test server/tests/neon-staging-application-dispatch.test.mjs
```

Coverage includes keyframe normalization, repository persistence, migration contract, tenant-scoped plan lifecycle, approval, queue dispatch and unauthorized requests.

## Release boundary

Migration 0020 is committed to source control only; it has not been applied. The new endpoints remain gated by the existing authenticated Neon staging application dispatch. Provider execution still requires a separately configured worker, verified adapter, private media I/O, visual QA, authoritative actual-cost evidence, a fresh matching preflight quote and idempotent credit settlement.

No provider requests, credit charges, storage provisioning, secrets, paid infrastructure or production deployments are performed by this batch.
