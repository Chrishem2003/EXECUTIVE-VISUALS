# Batch 343 — Seedance 2.5 Flash private video-to-video

## Implemented

- Enables Seedance 2.5 Flash for private source-video reference, extend and edit operations in the durable Runway cloud worker.
- Requires an owner/project-resolved source upload and probed source metadata before provider submission.
- Enforces source duration no longer than 30 seconds and a minimum 480p source.
- Reference mode renders at 720p with an explicitly mapped supported ratio.
- Extend and edit modes omit an explicit output ratio and preserve the source framing; edit requires `duration: "auto"`.
- Preserves optional generated-audio control.
- Exposes the operation in the model catalog and capability atlas.
- Adds a direct request builder and tests for all three modes, source upload, ratio behavior and provider-worker registration.

## Deliberate boundaries

- Extra reference collections in Flash video-to-video are rejected until the private worker supports their full per-reference validation and cost accounting.
- Timestamped keyframe overlays, draft previews, 1080p/4K output and MOV ingestion remain disabled in this adapter.
- Provider execution remains behind the existing exact model allowlist, cloud worker enablement, remote execution opt-in, authoritative task-level billing and private-output ingestion gates.

## Source

Runway Dev's current API input documentation describes Seedance 2.5 Flash video-to-video modes, 720p output, reference limits and source-video requirements:
https://docs.dev.runwayml.com/assets/inputs/
