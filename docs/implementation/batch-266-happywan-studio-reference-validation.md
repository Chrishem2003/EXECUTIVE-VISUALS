# Batch 266 — validate HappyWan Video Studio reference selections before preflight

## Finding

The customer-facing Video Studio exposed the HappyWan image, video and audio reference pickers, but its form handler forwarded selected IDs directly to the generation workflow. The durable server path independently validates project ownership, media types, probed durations and provider limits, but the UI did not give immediate, model-aware feedback for count limits, duplicate roles or incompatible edit/extend selections.

## Changes

- Add a shared core validator for HappyWan reference selections.
- Enforce 50 image, 9 additional video references for source-video mode (10 otherwise), and 10 audio reference limits before workflow preflight.
- Reject empty IDs, duplicates within or across input roles, and source/first-frame reuse.
- Require a source video for video-to-video mode.
- Reject additional video references in edit mode and all additional references in extend mode.
- Keep authoritative asset ownership, media-type, duration probing and provider payload validation on the server.
- Wire the validator into the main Video Studio form before the workflow request and add regression tests for the rules and UI integration.

## Safety

Client-side validation only. No provider calls, quotes, paid generations, credit reservations, storage writes, database writes, migrations, credential changes, deployments, production changes, merges or deletions.
