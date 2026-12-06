# Batch 331 — Review-only OpenTimelineIO editorial reconciliation

## User-facing workflow

Series Producer now offers **Review edited OTIO** beside the season OTIO export. Select an editor-returned `.otio` or JSON timeline (10 MB maximum) and the app compares it with the current selected season.

The review is read-only. It does not alter the series plan, shot durations, episode order, cloud timeline, media library or production approvals.

## Reconciliation behavior

- Confirms the OTIO Timeline.1 root and exactly one identifiable picture track.
- Rejects a project, series or season identity mismatch when identity metadata is present.
- Uses stable Executive Visuals shot IDs and episode IDs retained in clip metadata; a visible `[EVSHOT:…]` clip-name token recovers identity when an editor strips custom metadata.
- Compares imported clip durations at the season master frame rate.
- Reports reordered shots, trims, missing shots, unknown additions, duplicate IDs, disabled shots, explicit gaps and clips whose metadata was stripped.
- Uses stack-level identity metadata when an editor removes the timeline-root metadata.
- Rejects transition overlaps for manual conform rather than guessing how an NLE applied handles.
- Warns when an editor removes project/series/season identity metadata.
- Requires whole-frame durations and rejects malformed rational timing.

## Human approval boundary

The report is evidence for an editor to inspect. It never applies a changed cut automatically. Any later apply workflow must be a separate, explicit, audited action with a conflict check against the current season revision.

## Safety

- File parsing is limited to 10 MB and local browser memory.
- No media URLs are fetched, no source files are copied and no external media is imported.
- No provider calls, generation jobs, credit reservations, rendering or publication.
- The report explicitly returns `applied=false` and `mediaImported=false`.

## Verification

Twelve focused tests cover unchanged round-trip, trims/reorders, removed/unknown/unmapped clips, foreign project/season rejection, duplicate IDs, malformed timing, Clip.2 compatibility, stack identity fallback, explicit gaps, transition handling and non-execution safety flags. The suite is wired into `npm run verify:series`.
