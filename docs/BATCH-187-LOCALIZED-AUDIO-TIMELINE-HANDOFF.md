# Batch 187 — Localized audio handoff to the editorial timeline

## Delivered

Completed private ElevenLabs dubbing outputs can now be inserted directly into the existing editorial timeline as editable dialogue clips.

- Adds `insertWorkflowDubbingAsset` to the typed timeline core.
- Adds a dedicated `Dubbed Audio · <locale>` audio lane for each target locale.
- Reuses a locale lane only when the insertion range does not overlap an enabled clip.
- Creates another lane for overlapping takes, preserving every existing clip.
- Stores provider, locale, source asset, provider project and language references in clip provenance metadata.
- Adds a Timeline Workspace handoff panel that lists only completed audio outputs with verified duration and matching project provenance.
- Uses the current playhead as the default insertion point.
- Saves the new timeline revision through the existing undo, recovery and persistence path.

## Safety and behavior

- Original source video and audio clips are never replaced or modified.
- Private source and output assets remain immutable; the timeline references the existing private output asset ID.
- No provider call, generation, regeneration, credit reservation or settlement is triggered by insertion.
- The browser eligibility filter is a usability check only. Existing server-side asset authorization, project membership and media validation remain authoritative when saving.
- Unsupported audio formats, malformed locales, missing source provenance, invalid durations and out-of-range insertion positions are rejected.
- The output is a separate audio lane, not a flattened mix. Users can audition, mute, solo, adjust gain and master it through the existing editor.

## Verification

```sh
node --experimental-strip-types --test server/tests/workflow-video-timeline-handoff.test.mjs
npm run typecheck
npm run build
```

The tests cover non-destructive insertion, locale lane reuse, overlap isolation, provenance metadata, valid timeline structure and invalid input rejection.

## Scope boundary

This handoff assumes the dubbing worker has already produced a private audio asset and the asset record exposes verified duration and provider provenance metadata. It does not activate the ElevenLabs worker, apply database migrations, alter billing, or deploy to production.
