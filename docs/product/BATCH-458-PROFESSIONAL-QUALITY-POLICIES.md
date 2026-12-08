# Batch 458 — professional workflow quality policies

## Objective

Make the existing durable FFmpeg quality-check node configurable for real delivery requirements, while keeping automated inspection distinct from perceptual review and editorial approval.

## Implemented

- Add fail-closed policy validation for required video/audio streams.
- Add bounded minimum and maximum duration policies (0 disables a bound; maximum cannot be below minimum).
- Add a minimum frame-rate policy, parsed from FFprobe rational frame-rate values.
- Add a minimum audio-channel policy.
- Preserve existing minimum width and height policies.
- Convert policy violations into explicit error findings so the workflow result is `needs-attention`, never a false pass.
- Expose the policies in the workflow-node inspector and persist them into the saved node configuration.
- Add adapter and UI contract tests for passing, failing and malformed policy configurations.

## Safety and limitations

- Inspection remains read-only and uses the existing lease-aware cloud media worker.
- Completion still requires durable measured-compute settlement.
- Only tenant-scoped ready private audio/video assets are eligible.
- No provider call, hosted migration, staging mutation, paid infrastructure, deployment or production change is included.
- A technical pass is not a perceptual-quality, rights, claims, color-accuracy or editorial certification. Human review remains required where appropriate.

## Verification

Run `npm run verify:neon-workflow-execution`, `npm run typecheck` and the exact-head CI matrix. This feature remains on the Batch 458 branch until exact-head checks and the upstream staging acceptance gates are reviewed.
