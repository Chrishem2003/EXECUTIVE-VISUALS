# Batch 459 — governed internal FFmpeg compute settlement

## Objective

Connect the revision-pinned Neon timeline renderer to the existing owner-approved provider budget, immutable rate-card snapshot, lease-fenced operation journal and final financial settlement. The renderer must not run unpriced or leave ambiguous work eligible for automatic replay.

## Implemented on this feature branch

- Add an opt-in, admin-attested internal FFmpeg render-second rate-card configuration. No default rate is invented.
- Expose the durable task receipt, measured worker processing time, actual compute cost, output hash and settlement evidence in workflow run history.
- Require a saved timeline ID/revision and an explicit bounded render-time estimate before the workflow quote can be created.
- Reserve the estimated USD budget through the existing workflow quote and owner-approval path.
- Extend the provider-operation journal with a narrowly scoped `timeline_render` operation and `render_second` rate-card contract for provider `ffmpeg` / model `cloud-timeline-renderer`.
- Add a lease-scoped compute settlement adapter that reads the immutable reservation snapshot, measures actual render processing time, calculates actual cost using that snapshot, and writes a durable task receipt.
- Mark the operation as submitting before FFmpeg starts. Completed retries reuse the verified private output and receipt instead of rendering or charging again.
- Ambiguous interrupted attempts are moved to reconciliation-required; automatic rerender is blocked.
- Recovering a completed render re-verifies tenant scope, timeline revision, private asset metadata, object size and SHA-256.
- Compose the default timeline worker adapter only when `NEON_WORKFLOW_TIMELINE_RENDER_ENABLED=true`.
- Gate timeline readiness on migration 0030, private storage, timeline workspace, approved quote, settlement resolver and worker release.
- Add unit, adapter, worker-composition, repository and migration-contract tests.

## Required operator configuration

This branch does not set any rate or enable the feature. After the real Render/worker cost allocation is reviewed and approved, an operator must configure:

- `NEON_WORKFLOW_TIMELINE_RENDER_ENABLED=true`
- `NEON_WORKFLOW_FFMPEG_RATE_CARD_ENABLED=true`
- `NEON_WORKFLOW_FFMPEG_RATE_CARD_VERSION`
- `NEON_WORKFLOW_FFMPEG_RATE_SOURCE_REFERENCE`
- `NEON_WORKFLOW_FFMPEG_RATE_SOURCE_FINGERPRINT` (SHA-256 of the approved source/evidence)
- `NEON_WORKFLOW_FFMPEG_RATE_CHECKED_AT`
- `NEON_WORKFLOW_FFMPEG_RATE_EFFECTIVE_FROM`
- `NEON_WORKFLOW_FFMPEG_RENDER_SECOND_MINOR` (USD minor units per measured render second)
- Optional `NEON_WORKFLOW_FFMPEG_MIN_GENERATION_MINOR`, `NEON_WORKFLOW_FFMPEG_RATE_EFFECTIVE_TO`, and HTTPS `NEON_WORKFLOW_FFMPEG_RATE_SOURCE_URL`

The `render_second` unit means measured worker processing wall-clock seconds (materialization, FFmpeg execution, probe/provenance work and private publication), not output-video duration. The exact rate, evidence fingerprint and source reference must come from the owner's reviewed cost model. No sample value in tests is a production price.

## Migration

Source-controlled migration: `database/neon/migrations/0030_workflow_internal_ffmpeg_compute_settlement.sql`.

It extends only the existing provider-operation journal for the FFmpeg timeline operation. It is not applied to Neon staging or production by this batch.

## Safety and release gates

- No remote video provider is called by this internal FFmpeg settlement path.
- No hosted migration, Render environment change, staging restart, production deployment, paid infrastructure purchase or production data mutation is included.
- Timeline rendering remains fail-closed until the approved rate card is configured, migration 0030 is applied through the approved staging process, and exact-head CI plus authenticated staging acceptance pass.
- A worker-processing-time estimate is a reservation input, not the billable measurement. Actual measured worker processing time and the immutable rate-card snapshot determine settlement.
- If measured cost exceeds the approved reservation or an attempt is ambiguous, the workflow is held for reconciliation; it does not silently overdraw credits or rerender.
