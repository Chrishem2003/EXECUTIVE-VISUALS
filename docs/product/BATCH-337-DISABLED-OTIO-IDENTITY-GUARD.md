# Batch 337 — Validate disabled OTIO shot identities

## Problem

The Batch 336 timing correction made disabled clips participate in frame accounting, but disabled clips still bypassed the normal stable shot-identity checks. A disabled clip could therefore carry a foreign shot ID without appearing in the unknown-clip report, and duplicate IDs split between disabled and enabled clips could evade duplicate detection.

## Change

- Extract stable shot IDs from disabled clip metadata or the same stable-ID name fallback used for enabled clips.
- Report disabled foreign IDs as unknown clip identities.
- Detect duplicate shot IDs across enabled and disabled clips.
- Keep disabled known shots excluded from matched shots so they remain visible as missing from the active edit.
- Calculate matched-shot counts from expected season shot IDs, not arithmetic that can be distorted by unknown disabled clips.
- Preserve Batch 336 duration validation and frame-position accounting.

## Tests

Covers foreign disabled IDs, duplicates spanning enabled and disabled clips, matched-shot counts, and all Batch 336 timing cases.

## Safety

Review-only. No source timeline mutation, media import, provider submission, credit reservation, render, publication or database/infrastructure change.
