# Batch 349 — Seedance 2.5 full-profile video-to-video parity

## Gap closed

The full Seedance 2.5 provider adapter already supported source-video reference, extend and edit operations, but the shared Runway gateway catalog and synchronous video-to-video payload builder exposed only Seedance 2.5 Flash. This left the full model's verified editing capability unavailable through the shared gateway path.

## Implemented

- Adds full Seedance 2.5 to the gateway's verified video-to-video model allowlist.
- Advertises video-to-video in the model capability catalogue for full Seedance 2.5.
- Adds explicit reference, extend and edit payload modes.
- Reference mode uses the existing model-specific ratio and resolution mapper (480p, 720p, 1080p and 4K) and the documented 4–30 second duration range.
- Edit mode requires `duration: "auto"` and omits output ratio/duration overrides so the source clip controls them.
- Extend mode accepts `"auto"` or a validated 4–30 second duration.
- Draft preview remains limited to reference mode and the documented 480p tier.
- Preserves optional generated-audio control.
- Keeps timestamped keyframe overlays disabled for this Seedance video-to-video path.
- Keeps MP4 as the only accepted output container in this path because the current private media ingestion contract validates MP4.
- Passes mode, resolution, aspect ratio, duration, draft and audio options through the synchronous governed helper.
- Adds payload, invalid-input, capability-catalogue and task-submission tests.

## Safety and billing

- Source media must already be represented by a Runway ephemeral upload URI created after server-side owner/project authorization.
- No public URL or browser-supplied local path is accepted as the source.
- The original source asset is not modified.
- Existing worker gates, remote opt-in, provider credentials, task reconciliation, private output ingestion and authoritative actual-cost settlement remain required.
- No provider credentials, hosted environment variables, remote execution gates, migrations, paid infrastructure or production deployment are changed by this batch.

## Provider evidence

Runway's official Seedance 2.5 documentation describes video-to-video reference, edit and extend modes, 4–30 second output/reference generation, and source-matched edit behavior. The gateway deliberately retains the narrower MP4 ingestion contract and 480p-only draft path until broader output ingestion is accepted.

- https://docs.dev.runwayml.com/guides/models/
- https://docs.dev.runwayml.com/api/
- https://dev.runway.com/learn/seedance-2-5-api

## Release gate

This feature is not considered production-enabled merely because the adapter and tests exist. It remains subject to the existing provider allowlist, explicit remote execution approval, budget reservation, durable job lifecycle, private output ingestion and billing settlement gates.
