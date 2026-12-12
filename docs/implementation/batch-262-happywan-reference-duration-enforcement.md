# Batch 262 — preserve probed HappyWan reference durations through submission

## Finding

The private source resolver already probes every HappyWan reference video and audio asset, and the video-to-video path carries those durations into its gateway validation. The text-to-video and image-to-video upload paths discarded the probed durations when converting private assets into Runway ephemeral uploads. Their gateway validators therefore could not enforce the provider's combined reference-duration limits or the combined reference-video/output limit.

## Changes

- Preserve server-probed `durationSeconds` metadata when the cloud adapter uploads HappyWan reference videos and audio for text-to-video and image-to-video.
- Validate each reference's type and probed duration (2–45 seconds).
- Enforce the 45-second combined cap independently for reference video and reference audio collections.
- Enforce the 90-second combined reference-video plus output limit.
- Strip internal duration metadata from the provider request; send only the documented `type` and `uri` fields.
- Add gateway and adapter regression tests for valid, missing, and over-limit metadata.

## Safety

No provider calls, paid generations, storage writes, migrations, credential changes, staging deployments or production changes. Provider execution remains behind existing default-off gates.

## Source contract

Runway Dev HappyWan API, updated December 12, 2026: https://dev.runway.com/learn/happywan-api
