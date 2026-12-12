# Batch 271 — fail closed on invalid HappyWan quote-duration evidence

## Finding

The HappyWan private source resolver compared probed source/video/audio durations against quoted aggregate values using `Math.abs(Number(value) - actual) > tolerance`. A non-numeric string converts to `NaN`; comparisons against `NaN` are false, so malformed quote evidence could bypass the intended equality check.

## Changes

- Centralize quoted-duration evidence validation.
- Require quoted duration evidence whenever a source or reference asset is present.
- Require a finite, non-negative numeric value.
- Require the quote to match private FFprobe evidence within the existing 50 ms tolerance.
- Apply the same check to source video duration, aggregate reference-video duration and aggregate reference-audio duration.
- Add regression cases for malformed strings and stale numeric values across all three evidence fields.

## Safety

Deterministic source, test and documentation changes only. No provider submissions, paid generations, uploads, storage writes, database writes, migrations, credential changes, deployments, merges or production changes.
