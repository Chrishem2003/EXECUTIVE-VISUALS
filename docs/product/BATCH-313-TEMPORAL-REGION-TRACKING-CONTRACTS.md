# Batch 313 — Temporal region tracking contracts

## Competitive rationale

Timestamped frame edits are increasingly central to AI video workflows. A professional production planner also needs to describe how an edit region moves through a shot, rather than assuming one static rectangle remains attached to a moving subject.

## Implemented

- Extends Batch 312 region scopes with optional temporal tracks.
- Each track requires two to five samples.
- Every sample must reference an existing source keyframe timestamp in the selected segment.
- Sample timestamps must be strictly increasing.
- Every sample carries a validated normalized rectangle fully inside the frame.
- Declares `trackingMode: keyframe-track` and `interpolation: linear-normalized`.
- Keeps static single-keyframe region scopes backward compatible and marks them `trackingMode: static`.
- Rejects mixed static/temporal declarations, insufficient samples, unordered timestamps, missing keyframe anchors and invalid geometry.
- Preserves the explicit outside-region preservation policy.

## Safety boundary

This describes a deterministic region trajectory for a downstream editor or mask/tracking service. It does not perform computer-vision tracking, segmentation, optical flow, pixel inspection or semantic-preservation certification. The downstream execution adapter must resolve and authorize private frame assets, compute or validate actual masks, and prove its output before acceptance. No provider calls, spend reservations, credit changes or timeline writes are performed here.

## Verification

`npm run verify:video-edit-session-planner`

CI typecheck, build, planner tests, product verification and all other required workflows must pass before merge.
