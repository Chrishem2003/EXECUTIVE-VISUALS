# Batch 351 — Seedance video-to-video multimodal references

## Gap closed

Batch 349 exposed full Seedance 2.5 video-to-video reference, extend and edit modes, but the shared video-to-video gateway only forwarded the source clip and prompt. Official Runway Dev documentation also permits additional image, video and audio references on the video-to-video endpoint.

## Implemented

- Extends the video-to-video payload builder with `references`, `referenceVideos` and `referenceAudio`.
- Full Seedance 2.5 supports up to 30 image, 9 additional video and 10 audio references alongside the source clip.
- Seedance 2.5 Flash supports up to 10 image, 4 additional video and 5 audio references alongside the source clip.
- Enforces Runway ephemeral upload URIs for every source/reference asset; public URLs and arbitrary local paths are rejected.
- Extends the governed `editRunwayVideo` helper to accept already-authorized ephemeral URIs or upload buffers for additional references.
- Validates all reference arrays and model-specific count limits before provider submission.
- Keeps non-Seedance video-to-video models from accepting unsupported multimodal reference arrays.
- Adds payload-boundary tests and a mocked governed task-submission test proving the references reach the provider request.
- Corrects the shared Seedance draft ratio mapping to send actual 480p dimensions consistently across text-to-video and video-to-video, matching the image-to-video path and provider draft contract.

## Safety and lifecycle

- Callers remain responsible for resolving source and reference assets through authenticated project/tenant authorization before invoking the helper.
- Buffer references are uploaded to Runway ephemeral storage; URI references must already be Runway ephemeral uploads.
- Original assets remain immutable.
- Existing remote-execution opt-in, provider task reconciliation, private MP4 ingestion and authoritative actual-cost settlement remain required.
- No credentials, environment variables, paid resources, migrations or production deployment changed.

## Provider evidence

Runway's official Seedance 2.5 API guide documents 30 image, 9 video and 10 audio references for video-to-video, alongside the source video. The full model's text-to-video endpoint allows 10 video references; one slot is reserved for the source clip in video-to-video.

- https://dev.runwayml.com/learn/seedance-2-5-api
- https://docs.dev.runwayml.com/assets/inputs/

## Release gate

This batch is not production-enabled by itself. It requires CI/review and remains behind the existing provider authorization, budget, worker, ingestion and settlement gates.
