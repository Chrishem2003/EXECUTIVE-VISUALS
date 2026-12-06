# Batch 333 — OTIO source-plan revision fingerprint

## Problem

A returned OTIO file can retain the same shot IDs and durations even after the creative plan changes (for example, a prompt, story-bible rule or scene description is updated). Timing-only reconciliation would not make that stale source revision obvious.

## Change

The season edit assembly now carries a deterministic 64-bit FNV-1a source revision token derived from the selected series defaults, story bible, season contents and source update timestamp. This is a change-detection token only; it is not a cryptographic integrity or authorization mechanism.

The token and source plan timestamp are copied into both timeline-root and stack-level OTIO metadata. The two metadata locations improve survival when an editor strips one level.

## Review behavior

- Exact token match: source plan revision is current.
- Different token: report warns that the series or season changed after export and marks the review as changed.
- Missing token: report marks source revision unverified and requires human inspection.
- Project, series and season identity checks remain separate and continue to reject explicit mismatches.

The Series Producer review summary displays `matches`, `stale` or `unverified` for the source plan revision.

## Tests

Fourteen focused reconciliation cases now cover unchanged round-trip, stale prompt/plan edits, missing revision metadata, root/stack identity fallback, Clip.2, Clip.1, gaps, transition safety, trims, reorder, removals, duplicates, unknown clips and invalid timing.

## Safety

The token is informational change detection, not a security boundary. The review remains read-only and does not apply edits, mutate the source plan, import media, call providers, reserve credits, render or publish.


## Canonicalization update

Batch 334 versions the token as `fnv1a64c-v1-…` and canonicalizes nested JSON object keys before hashing. Arrays retain their authored order. This avoids false stale warnings caused only by object-key serialization order. The token remains non-cryptographic.
