# Batch 312 — Keyframe-anchored region edit scoping

## Competitive rationale

Runway Aleph 2.0 brings timestamped frame edits into connected creative workflows. Executive Visuals needs a stronger production contract around those edits: every localized region should be anchored to a known frame, map to an explicitly requested change, use deterministic frame-relative geometry, and state what happens outside the region.

## Implemented

- Adds optional `editRegions` to the existing multi-shot edit-session planner.
- Supports up to eight region scopes per edit.
- Requires unique stable region IDs.
- Requires each region target to appear in the edit's explicit `changeTargets`.
- Requires each region timestamp to match a supplied keyframe in the selected source segment.
- Validates positive normalized frame rectangles within [0,1] bounds, rejecting zero-area and out-of-frame regions.
- Makes the coordinate space explicit as `normalized-frame`.
- Declares `outsideRegionPolicy: preserve` in every region contract.
- Exposes total scoped region count in the session summary.
- Adds tests for valid region planning, missing keyframe anchors, target mismatch, invalid geometry and duplicate IDs.

## Safety boundary

This is deterministic edit-intent planning, not a segmentation or visual-comparison engine. It does not create masks, inspect pixels, claim semantic preservation, authorize referenced assets, submit provider jobs, reserve credits, or write to the timeline. Asset ownership and signed media resolution must be checked again by the execution service. Existing approval and execution gates remain unchanged.

## Verification

`npm run verify:video-edit-session-planner`

The existing CI quality workflow already runs this planner suite. Typecheck, build, all product verification jobs and other required workflows must pass before merge.
