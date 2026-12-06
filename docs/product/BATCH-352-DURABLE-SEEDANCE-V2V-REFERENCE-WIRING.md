# Batch 352 — Durable worker wiring for Seedance video-to-video references

## Gap closed

Batch 351 added multimodal references to the shared synchronous video-edit gateway. The durable cloud worker still had a separate Seedance video-to-video path that rejected Flash references and did not forward reference arrays. Without this batch, the feature would exist in the gateway but remain disconnected from the durable job lifecycle.

## Implemented

- Extends authenticated `prepareInput` handling for Seedance video-to-video to resolve private image, video and audio reference assets.
- Uploads buffer-backed references through the existing Runway ephemeral upload flow; already-uploaded references must be valid Runway ephemeral URIs.
- Enforces full Seedance 2.5 limits: 30 images, 9 additional videos and 10 audio references.
- Enforces Seedance 2.5 Flash limits: 10 images, 4 additional videos and 5 audio references.
- Performs count validation before uploading the source or any reference, preventing unnecessary ephemeral uploads for invalid requests.
- Removes the obsolete Flash video-to-video reference prohibition.
- Carries validated reference arrays through the durable worker's `/video_to_video` submission body for reference, extend and edit modes.
- Adds tests for full and Flash model submission, private asset upload, provider payload forwarding and pre-upload over-limit rejection.

## Authorization and lifecycle

- Asset ownership and tenant authorization remain the responsibility of the injected server-side `prepareInput` resolver.
- Browser-supplied asset IDs alone never become provider URLs; each resolved reference must become a Runway ephemeral URI.
- Source assets remain immutable.
- Existing remote opt-in, durable job leases, provider reconciliation, private output ingestion and authoritative actual-cost settlement remain mandatory.
- No credentials, hosted environment variables, provider spending, migrations, paid infrastructure or production deployment changed.

## Provider evidence

Runway's official Seedance 2.5 API guide documents additional image, video and audio references on the video-to-video endpoint, with the source clip occupying one of the video slots.

- https://dev.runwayml.com/learn/seedance-2-5-api
- https://docs.dev.runwayml.com/assets/inputs/

## Release gate

This batch is not production-enabled merely because the worker can build the request. CI/review and the existing staging/provider release gates must pass first.
