# Batch 308 — Verified-source finishing planner

## Competitive research and design decisions

Research checked 2026-12-03 against official provider documentation:

- Higgsfield Editing Room supports moment-scoped edits, brush editing, relighting, stacked changes and original/result comparison: https://higgsfield.ai/blog/higgsfield-editing-room
- Runway's developer guide describes a finishing sequence of upscaling, frame-rate enhancement and HDR conversion after the other picture steps. Its Dev API describes Ruby as accepting inputs up to 4K: https://dev.runwayml.com/learn/edit-and-finish-video-api
- Runway's consumer Help Center separately states that its consumer HDR workflow has a lower input-resolution ceiling and advises HDR before 4K upscaling: https://help.runwayml.com/hc/en-us/articles/55474983733395-Upscaling-videos-and-images

These are different product surfaces and must not be collapsed into one universal rule. Executive Visuals uses the Runway Dev API adapter contract for remote planning. The API workflow therefore retains the documented order: upscale → frame-rate enhancement → HDR. Execution must still revalidate the exact adapter, source and output limits before each stage.

## Implemented

- New project-scoped `POST /api/cloud/assets/:assetId/finishing-plan` endpoint.
- Source asset is resolved by the authenticated server from the private cloud asset repository; the request cannot supply owner, project, dimensions, duration, frame rate, transfer characteristic or SHA-256.
- Requires the asset's saved cloud-worker FFprobe record, video stream, supported frame rate and explicit recognized SDR/HDR transfer characteristic.
- Rejects unprobed, audio-only, unknown-color-range, out-of-scope and unsupported-length assets.
- Adds a verified-source finishing planner and a Cloud Timeline workspace panel.
- Shows source SHA-256, probed dimensions, frame rate, dynamic range, per-stage estimate and aggregate budget.
- Computes the Ruby HDR cost tier using estimated post-upscale dimensions when an upscale stage precedes HDR. This prevents the old under-estimate where a 1080p source was priced for HDR at 1080p despite a planned 4K intermediate.
- Preserves the planning-only boundary: no provider call, spend reservation, approval, timeline mutation or output publication.
- Adds unit and cloud API tests and a CI verification script.

## Pricing estimate semantics

For an 8-second 1920×1080 SDR source at 30 FPS, with 4K upscale, 60 FPS enhancement and HDR10:
- 240 source-rate output frames are priced for the upscaler.
- Frame-rate enhancement is priced on the input duration.
- HDR pricing uses an estimated 4096×2304 post-upscale intermediate, above the 4-megapixel Ruby rate threshold.
- Illustrative aggregate provider estimate: USD 6.12.

The estimated post-upscale dimensions are for planning only. At execution time, probe the actual upscaler derivative and recalculate downstream Ruby pricing from the actual dimensions before any spend reservation or provider submission.

## Verification

- `npm run verify:video-finishing-workflow-planner`
  - workflow planner unit tests
  - verified source planner tests
  - cloud timeline API tests

## Release boundary

No paid infrastructure, production deployment, worker activation or remote provider execution is enabled by this batch. A future execution milestone still needs current provider quote validation, request-bound approval, durable budget reservation, worker lease fencing, private derivative ingestion, output probe and audit receipt.
