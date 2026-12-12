# Batch 258 — HappyWan durable video reference, edit and extend

## Verified API contract
Runway Dev's HappyWan API documentation confirms three video-to-video modes:
- `reference`: use the source clip as context for a newly generated clip; accepts image, video and audio references.
- `edit`: transform the source in place; output follows source duration and framing, so the request must omit duration; image and audio references are supported, but additional video references are not.
- `extend`: generate new footage before or after the source; requires a new duration and accepts no additional references. The provider returns only the new footage, which must be joined to the source by the timeline/render pipeline.

The source video is supplied as `promptVideo`. For edit and extend, `ratio` is a quality selector (`auto_480p`, `auto_720p`, `auto_1080p`); reference mode uses the documented pixel ratio map. Executive Visuals defaults to 720p as a deliberate cost-control choice rather than inheriting Runway's 1080p auto default. Source plus output duration must not exceed 90 seconds.

## Implementation
- Adds HappyWan and HappyWan Prime to the verified video-to-video model registry and capability catalog.
- Adds a strict model-specific request builder for all three modes, including mode-specific references, duration rules, source metadata and output format.
- Extends the durable worker's project-scoped source resolution and Runway ephemeral upload path.
- Supports 50 image references, up to 9 additional video references in reference mode, and 10 audio references; validates probed video/audio reference durations and 45-second aggregate limits.
- Supports edit-mode image/audio references while rejecting additional videos; rejects all references in extend mode.
- Preserves the existing task submission, polling, private output ingestion and authoritative task-level billing resolver.
- Adds non-billable preflight estimates for text, image and video modes using the dated published HappyWan/HappyWan Prime pricing schedule.
- Adds regression coverage for reference/edit/extend request payloads, source uploads, private media ingestion, preflight price validation and contiguous timeline composition.

## Safety and product behavior
- The provider model still requires the exact server-side model allowlist, credentials, worker readiness and remote execution approval.
- Preflight returns estimates only; it does not create provider tasks or reserve credits.
- Extend output is returned as a derivative segment. The workflow timeline handoff now inserts the verified original source and generated extension as contiguous clips in one saved timeline edit, with immutable-source and segment-lineage metadata; the original asset is never overwritten.
- MP4 remains the only accepted output format for the current private media ingestor.
- No provider request, paid generation, credit reservation, storage write, hosted migration, secret change, service change, deployment, production merge or data mutation was performed.

## Official references
- https://dev.runway.com/learn/happywan-api
- https://docs.dev.runwayml.com/api/
- https://docs.dev.runwayml.com/assets/inputs/
