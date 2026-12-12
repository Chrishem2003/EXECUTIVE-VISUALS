# Batch 310 — Pipeline-enforced finishing output acceptance

## Competitive and technical rationale

Recent official releases from Higgsfield and Runway demonstrate that professional AI video products increasingly combine localized editing, multi-shot changes, frame-guided revisions, finishing and reusable workflows. Executive Visuals must go beyond a planning estimate: every accepted finishing derivative must be proven before the next stage can consume it.

## Implemented

- Integrates Batch 309's deterministic derivative validator into the existing checkpointed finishing pipeline.
- Accepts versioned output acceptance contracts bound to exact pipeline step IDs and kinds.
- When acceptance mode is enabled, requires a contract for every upscale, frame-rate and HDR stage before any adapter is resolved or executed.
- Validates each provider/worker derivative against the immediate preceding asset, its private FFprobe metadata, owner/project scope, SHA-256 digests and exact lineage receipt.
- Rejects invalid derivatives before saving a successful checkpoint.
- Persists the acceptance result alongside the existing checkpoint record.
- Revalidates output metadata and lineage before reusing a checkpoint; legacy checkpoints without acceptance evidence fail closed in acceptance mode.
- Keeps existing workflows that do not supply acceptance contracts backward compatible.
- Adds integration tests for successful acceptance, output rejection, missing/mismatched contracts, checkpoint tampering and legacy checkpoint rejection.

## Execution and safety boundary

This is pipeline-level evidence enforcement. It does not add provider credentials, activate a worker, create spend reservations, change customer credits, bypass approval gates, mutate original assets, perform migrations, or deploy production.

The existing cloud checkpoint repository scopes checkpoint reads/writes to the authenticated owner and project. A production worker must still persist the checkpoint and acceptance receipt atomically under its current lease fence; this batch does not claim to implement or replace lease fencing.

## Verification

`npm run verify:video-finishing-output-acceptance`

This runs both the validator unit suite and the pipeline integration suite. Existing CI quality and product verification remain required.
