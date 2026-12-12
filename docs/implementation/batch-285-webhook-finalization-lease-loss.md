# Batch 285 — classify fenced inbox finalization loss

## Change

The ElevenLabs webhook worker now handles the repository's explicit `WORKFLOW_DUBBING_WEBHOOK_LEASE_LOST` response from the final inbox state transition. A stale worker reports `lease_lost` with `finished: false` rather than bubbling a known concurrency outcome as an unclassified worker exception.

Unexpected persistence failures continue to propagate so operational failures are not disguised as lease contention.

## Regression coverage

- A fenced finalization rejection becomes a `lease_lost` result.
- No subsequent claim is made by the single-cycle worker.
- Unexpected repository failures remain visible to the caller.

## Safety

Source, tests and implementation note only. No database writes, migrations, provider calls, paid operations, credentials, deployments, production changes, merges or deletions.