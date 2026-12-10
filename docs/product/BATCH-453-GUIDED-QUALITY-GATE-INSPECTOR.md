# Batch 453 — guided quality gate inspector

## Objective

Make the existing durable FFprobe/FFmpeg quality-check node understandable and configurable in the customer workflow canvas without requiring customers to edit raw JSON.

## Implemented

- Adds a dedicated Quality Gate inspector with minimum width and height controls in whole pixels.
- Uses explicit bounds from 0 to 16,384; zero disables the corresponding constraint.
- Persists both constraints into the node's existing configuration, preserving the existing workflow graph and revision path.
- Initializes new quality-check nodes with disabled constraints so adding a node does not silently impose an arbitrary delivery profile.
- Explains that the source must be a ready private audio or video project asset connected to Media; image assets are not supported by FFprobe delivery inspection.
- Shows the limitation that automated technical QC does not certify perceptual quality, rights, colour accuracy or editorial approval.
- Adds dedicated inspector styling and UI contract tests.
- Tightens the server adapter to reject image/non-audio/non-video assets before FFprobe execution and before compute settlement.

## Safety and accounting

- No new provider, job queue, storage path, billing system or migration.
- The existing tenant-scoped private asset lookup, worker lease checks and durable measured-compute settlement remain mandatory.
- Unsupported image assets fail before inspection; no charge or quality result is fabricated.
- This does not enable the quality adapter in staging. The actual runtime factory still must be supplied and pass readiness.

## Verification

The new UI contract and adapter media-type tests are included in the Neon workflow verification commands. Exact-head CI and typecheck/build are required.

## Remaining release gates

Live private storage round-trip, tenant isolation, worker lease/recovery, real staging quality execution, and authenticated browser acceptance remain outstanding. No staging migration, restart, production deployment, paid provider execution or historical data change is included.
