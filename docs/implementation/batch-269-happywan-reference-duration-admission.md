# Batch 269 — enforce HappyWan reference-media duration admission

## Finding

HappyWan text-to-video and image-to-video reference paths uploaded video/audio reference assets without checking their probed durations. The video-to-video path already enforced per-clip and aggregate duration limits.

Runway's current input guidance requires each HappyWan reference clip to be 2–45 seconds, with video references capped at 45 seconds combined and audio references capped at 45 seconds combined.

## Changes

- Validate every video and audio reference has trusted numeric probe duration from 2 through 45 seconds.
- Enforce separate 45-second aggregate caps for video and audio references.
- Perform checks before any ephemeral provider upload.
- Carry duration evidence from the private asset resolver into the gateway admission layer.
- Revalidate duration evidence in both text-to-video and image-to-video payload builders.
- Strip internal duration metadata from the outbound provider request; the provider receives only its documented typed media URI fields.
- Add regression coverage for missing, out-of-range and over-aggregate references and valid admission.

## Safety

Deterministic validation, tests and documentation only. Invalid inputs fail before upload. No provider requests, paid generations, credit reservations, storage writes, database writes, migrations, credential changes, deployments, merges or production changes.
