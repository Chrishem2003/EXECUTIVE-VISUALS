# Batch 336 — Preserve disabled OTIO clip timing

## Problem

The season OTIO reconciliation review recorded disabled picture clips but skipped their source-range validation and did not advance the timeline cursor or imported sequence index. This caused later enabled clips to appear shifted or reordered even when the editor had only disabled a shot. It also allowed malformed timing on disabled clips to bypass the same rational-frame validation applied to enabled clips.

## Change

- Validate every disabled clip's source-range duration using the season master frame rate.
- Advance the timeline cursor by the disabled clip's duration.
- Advance the imported sequence index while keeping the disabled shot excluded from the matched set.
- Preserve the disabled shot ID in the report so it remains visibly missing from the active edit.
- Reject disabled clips with missing, non-positive, fractional-frame or otherwise invalid timing.

## Tests

- A disabled first shot remains a reported disabled/missing shot while all later clips retain their original frame positions.
- Malformed timing on a disabled clip fails closed.
- Existing OTIO identity, revision, duplicate, reorder, gap and transition tests remain in the same verification suite.

## Safety

Review-only reconciliation. No series plan or timeline is mutated; no media is imported; no provider job, credit reservation, render or publication action is performed.
