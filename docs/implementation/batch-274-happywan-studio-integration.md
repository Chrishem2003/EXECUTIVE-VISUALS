# Batch 274 — consolidate HappyWan rights, keyframes and reference admission

## Integration

Consolidates the previously separate HappyWan Studio feature branches on the canonical Video Studio feature line.

## Delivered

- Integrates first/last-frame capability metadata for HappyWan and HappyWan Prime.
- Preserves probed reference-video and reference-audio durations from private asset resolution through adapter admission.
- Rejects missing, out-of-range and over-aggregate references before ephemeral uploads.
- Retains the gateway's 45-second per-media aggregate checks and 90-second reference-video plus output limit.
- Strips probe-only duration metadata from outbound Runway provider payloads.
- Binds explicit media-rights attestation into the immutable workflow request hash.
- Requires rights confirmation for source-video edit/extend/reference workflows.
- Adds adapter and contract regression coverage.

## Integration note

The merge preserves the stronger Batch 261 gateway checks, including the 90-second video-reference/output bound, while adding Batch 269's earlier adapter-side rejection. It intentionally keeps typed reference URI payloads rather than dropping reference collections.

## Safety

Code, deterministic tests and documentation only. No provider calls, paid generations, storage writes, database writes, migrations, credential changes, deployments, merges or production changes.
