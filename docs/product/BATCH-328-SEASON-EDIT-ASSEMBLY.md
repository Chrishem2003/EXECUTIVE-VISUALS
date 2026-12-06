# Batch 328 — Season edit assembly

## User-facing change

Series Producer now offers **Export season edit assembly** alongside the season production-pack export. It publishes the current series plan to its private cloud project using the existing save flow, then downloads a deterministic JSON edit-assembly manifest for the selected season.

## What it contains

- An ordered, gapless season sequence with one entry per episode.
- The complete episode timeline document for each episode, including scene and shot markers and picture, audio, caption and overlay lanes.
- Master-sequence frame offsets and exclusive out-points.
- Native per-episode frame-rate metadata, so mixed frame rates are explicit rather than silently rewritten.
- A simple cut-based edit decision list for downstream conform and editor integrations.
- Aggregate episode, runtime, frame, scene and shot counts.

## Validation

- The series and selected season are validated before assembly.
- A private cloud project ID is required.
- All episodes must share the same aspect ratio; incompatible episodes fail closed with an actionable message.
- Episode timeline documents retain their own native frame rate; only master sequence offsets use the series default frame rate.
- Frame offsets are contiguous and gapless, with exclusive out-points to avoid off-by-one ambiguity.

## Safety

This is an editorial planning handoff, not a render. It does not copy media, create provider jobs, reserve credits, render video or publish a finished film. Each episode's timeline document remains a separate source timeline, referenced by the assembly manifest.

## Implementation

- `src/core/season-edit-assembly.ts` builds the deterministic season manifest.
- `src/platform/app.ts` adds the season-level export action.
- `server/tests/season-edit-assembly.test.mjs` covers gapless offsets, mixed frame-rate handling, aspect-ratio rejection and no-side-effect guarantees.
- `npm run verify:series` includes the new tests.
