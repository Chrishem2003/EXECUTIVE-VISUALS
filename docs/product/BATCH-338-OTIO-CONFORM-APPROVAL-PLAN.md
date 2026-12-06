# Batch 338 — Approval-gated OTIO conform plans

## Purpose

Turn the season OTIO reconciliation report into a deterministic editorial decision list. Editors need to understand the exact changes that would be required before an imported timeline can be conformed; a raw difference report is not an actionable approval artifact.

## Implemented

- Adds `buildSeasonOtioConformPlan`, a pure function that converts reconciliation results into stable action IDs and a reviewable decision list.
- Classifies missing shots as restore actions and changed timing/position as explicit conform actions.
- Classifies disabled shots, explicit gaps, unknown identities, unmapped clips and duplicate identities as human-review actions.
- Merges timing and position deltas for a shot into one action.
- Blocks approval eligibility when the source revision is missing/stale, reconciliation is invalid, or unresolved identity/gap/disabled-shot decisions remain.
- Keeps every action non-executable (`automaticallyApplicable: false`) and every plan preview-only.
- Extends `verify:series` to include six regression tests for unchanged, missing, disabled, stale revision, unknown/gap and duplicate cases.

## Safety boundary

This batch creates an approval artifact only. It does not apply edits, modify the source OTIO document, mutate a season plan, import media, reserve credits, submit providers, render, or publish. A separate implementation must consume explicit human approvals and revalidate the source revision before any future conform execution.
