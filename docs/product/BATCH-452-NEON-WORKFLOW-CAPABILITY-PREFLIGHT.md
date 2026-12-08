# Batch 452 — complete Neon workflow capability preflight wiring

## Objective

Make the authenticated Supabase/Neon workflow API evaluate the complete runtime capability manifest before admitting a workflow run. A node must not be rejected merely because the API forgot to forward its adapter's readiness state, and no unavailable node may be queued.

## Implemented

- The API capability resolver now forwards independent readiness and blocker values for:
  - audio,
  - FFmpeg media operations,
  - video generation,
  - HeyGen translation,
  - image generation,
  - FFmpeg quality checks.
- The existing private asset registry, private storage and workspace-context readiness gates remain unchanged.
- Added regression coverage proving the API composition forwards all readiness fields and media/quality node families become executable only when their own verified adapter gates are true.
- No new queue, database, asset system, provider integration or billing path was introduced. The existing Neon node capability manifest remains the single authority.

## Safety semantics

- Readiness defaults to false. Missing fields never become success.
- The workflow API continues to reject unavailable nodes before creating a durable run.
- Quality checks remain unavailable until the staging runtime supplies the actual FFmpeg inspection adapter, tenant-scoped asset repository and measured-compute settlement callback.
- Media operations remain unavailable until the existing FFmpeg adapter, asset registry, private storage and worker readiness gates pass.
- No provider request is submitted by capability inspection.

## Verification

The exact-head GitHub Actions run is required. The regression suite checks the capability map and the API-to-runtime readiness bridge.

## Out of scope / release blockers

- This is not the complete SQLite-to-PostgreSQL API cutover tracked by issue #953.
- It does not authorize hosted migrations, staging restarts, historical SQLite export, production deployment, paid provider execution or infrastructure changes.
- Live private-storage, worker lease/recovery, tenant-isolation and authenticated browser acceptance remain separate release gates.
