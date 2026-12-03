# Batch 323 — Shot Reference Coverage Audit

## Purpose

Turn the timeline reference library into a measurable continuity-preparation workflow by letting editors declare required reference roles and audit every video shot.

## Included

- Timeline-scoped policy for required reference roles.
- Supported roles: character, product, wardrobe, location, prop, style and brand.
- Coverage calculation for every video clip in the timeline.
- Per-shot missing-role explanations and assigned-reference counts.
- Unused reference and unresolved assignment counts.
- Explicit unconfigured state; no coverage percentage is shown until the editor selects required roles.
- Bounded assessment of up to 5,000 shots and UI display of the first 100.
- Policy and results derive from the saved timeline document and explicit shot assignments.

## Evidence boundaries

The audit checks structured metadata only. It does not recognize faces, objects, wardrobe or locations, and does not claim that two references depict the same identity. A fully covered shot means only that all user-required reference roles have been assigned.

No model/provider calls, credit usage, new storage, migrations, paid infrastructure or production deployment.
