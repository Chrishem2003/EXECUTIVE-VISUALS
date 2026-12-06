# Batch 330 — OpenTimelineIO season export

## User-facing change

Series Producer adds **Export OpenTimelineIO for editors** beside the season JSON edit assembly. It uses the existing private-project save flow, builds the validated season assembly, then downloads an `.otio` interchange document.

## Interchange structure

- OTIO `Timeline.1` root and `Stack.1` container.
- One picture `Track.1` with a clip placeholder for each planned shot.
- Separate audio, captions and overlays lanes.
- RationalTime and TimeRange values use the season master frame rate.
- Shot metadata preserves episode, scene, shot, prompt, and absolute record-frame offsets.
- Episode sequence metadata preserves the original episode frame rates and delivery dimensions.

## Offline media behavior

No media URL or local file path is invented. Each planned shot uses an OTIO `MissingReference.1` with explicit planning-placeholder metadata. Audio, captions and overlays are represented as empty tracks with episode-level planning metadata until real approved media exists.

## Validation

- Checks OTIO input identity, project identity, frame rate and dimensions.
- Requires ordered, gapless episode offsets.
- Requires contiguous shot markers that exactly cover each episode.
- Verifies shot count and total frame count against the source season assembly.
- Rejects missing shot markers, malformed markers and cross-project timeline documents.

## Verification

`server/tests/season-open-timeline-io.test.mjs` covers schema shape, frame-accurate shot clips, lane separation, offline references, total consistency and invalid input rejection. The test is included in `npm run verify:series`.

## Safety

Editorial interchange only. No rendering, source-media copy, provider submission, credit reservation or publication.
