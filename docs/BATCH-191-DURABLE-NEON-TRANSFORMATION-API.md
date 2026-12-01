# Batch 191 — Durable Neon transformation API

## Implemented

The isolated Neon runtime now composes and exposes the durable video-transformation repository. The authenticated transformation API uses that repository whenever `NEON_STAGING_APPLICATION_DISPATCH_ENABLED=true`; the existing local SQLite plan path remains the non-Neon fallback.

The Neon-backed API supports:
- Create a durable transformation draft with a canonical SHA-256 request hash and owner-scoped idempotency key.
- Validate project write access and resolve source/reference assets before creating a plan.
- Require source video and image-only references in the same project.
- Require rights confirmation and explicit subject consent for person replacement.
- List plans by authenticated owner and project.
- Read plans by authenticated owner.
- Approve drafts only with a bounded estimate, a covering budget, currency, adapter and capability.
- Audit draft creation and approval through the existing application audit boundary.

## Database migration

`database/neon/migrations/0020_video_transformation_plan_reads.sql` adds owner-scoped plan lookup and bounded project listing RPCs. The functions use a fixed search path, SECURITY DEFINER where row access is required, explicit revocation from PUBLIC, and grants only to the application/worker login roles.

Migration 0020 is source-controlled only. It has **not** been applied to Neon.

## Execution boundary

The submit endpoint remains deliberately fail-closed. It does not enqueue `video.transform` until the dedicated transformation worker and its provider, private media, QA and cost-settlement composition pass staging acceptance. This avoids creating durable jobs that no worker can safely execute.

## Verification

```sh
npm run verify:transformations
npm run verify:neon-postgres
```

Tests cover canonical hashing, owner/project authorization, source/reference media types, rights and subject-consent checks, approval budgets, tenant-scoped plan reads and migration contract.

## Safety

No Neon migration was applied, no storage was provisioned, no provider call was made, no credentials were changed, and no production service was deployed.
