# Batch 342 — Seedance 2.5 Flash native model profile

## Why

Runway Dev's current model catalog includes Seedance 2.5 Flash as a distinct model ID, with lower-cost 480p/720p output and lower reference limits than full Seedance 2.5. The product must represent these limits accurately rather than silently route Flash requests through the full model's broader profile.

## Implemented

- Adds the exact `seedance2_5_flash` model ID and its 4–30 second duration range.
- Adds only the documented six aspect-ratio families and 480p/720p output tiers.
- Adds model-specific 10-image, 5-video and 5-audio reference limits for text-to-video.
- Adds image-to-video reference mode and first/last keyframe mode with the Flash-specific reference limits.
- Exposes native audio and reference capabilities in the provider capability atlas.
- Keeps draft mode, 1080p, 4K and video-to-video out of the Flash profile; these are not enabled by this adapter.
- Adds allowlist-based provider readiness and focused tests for catalog discovery, payload construction, limits and API-key resolution.
- Accepts `RUNWAY_API_KEY` as an alias for `RUNWAYML_API_SECRET`, matching the existing provider readiness resolver.

## Safety

The new model remains unavailable unless explicitly added to `RUNWAY_VIDEO_MODELS`, the provider gateway is enabled, remote execution is opted into, and the durable cloud video worker is enabled. This change does not modify hosted environment variables, enable provider spending, or submit a generation request.

The official model reference and current input constraints are documented at:
- https://docs.dev.runwayml.com/guides/models/
- https://docs.dev.runwayml.com/assets/inputs/


## Batch 343 — video-to-video extension

The follow-on implementation now enables the Flash profile for private source-video reference, extend and edit operations through the durable cloud worker. Source media is resolved inside the owner/project boundary, uploaded ephemerally, and probed before submission. Reference mode is constrained to 720p; extend/edit omit an explicit output ratio and follow the source video. Draft mode, timestamped keyframe overlays and MOV ingestion remain disabled in this adapter.
