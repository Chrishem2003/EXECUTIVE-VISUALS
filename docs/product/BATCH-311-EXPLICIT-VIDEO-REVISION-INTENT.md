# Batch 311 — Explicit video revision intent and preservation contracts

## Competitive rationale

Higgsfield Editing Room and Runway Edit Studio now support localized edits, stacked revisions, multi-shot changes and original-versus-edited review. Executive Visuals should not treat a free-form prompt as a complete production instruction. A professional revision request must declare what may change, what must remain intact, and what a human reviewer must verify before the edit is committed.

## Implemented

- Extends the existing multi-shot edit session planner with structured `changeTargets` and `preserveElements` fields.
- Validates both fields against a controlled revision-intent vocabulary and rejects duplicates or unsupported values.
- Rejects contradictory instructions that ask to change and preserve the same element.
- Rejects partial declarations instead of silently assuming missing preservation intent.
- Marks existing free-form-only edit requests as `clarification-required`, with concrete questions for the creative operator.
- Attaches a per-edit immutable intent contract and a consistent human-review checklist.
- Reports explicit-intent and clarification-required counts in the session summary.
- Keeps source immutability, selected-range isolation, non-execution and existing cost/route checks unchanged.
- Adds tests for explicit intent, incomplete intent, contradictions, duplicate values and unsupported values.

## Review checklist carried by each edit

1. Compare the revision against its exact source version.
2. Confirm requested changes are visible and localized.
3. Confirm declared preservation targets remain unchanged.
4. Review adjacent shots for identity, wardrobe, product and scene continuity.
5. Check shot boundaries, timing, audio synchronization and unintended cuts.
6. Require human approval before committing the revision to the production timeline.

## Safety boundary

This batch strengthens the planning contract only. It does not claim that the platform has automatically inspected pixels or verified semantic preservation. It does not submit provider requests, reserve credits, mutate timeline state, or activate editing providers. Existing execution gates remain authoritative.

## Verification

`npm run verify:video-edit-session-planner`

The existing CI step for multi-shot edit session planning runs the expanded suite. Typecheck, build, product verification and all other required CI workflows must pass before merge.
