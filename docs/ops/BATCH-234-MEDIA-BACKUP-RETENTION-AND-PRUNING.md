# Batch 234 — Media backup retention and safe pruning

## Purpose

Batch 234 adds a controlled retention policy for the content-addressed media backups created in Batch 232. It prevents the dedicated R2 backup bucket from growing indefinitely while preserving enough historical manifests and all media objects referenced by retained manifests.

This is a manual, owner-approved maintenance operation. It is not a scheduled cleanup job.

## Default policy

- Keep at least the latest 7 valid backup manifests.
- Keep every manifest completed within the last 30 days, even if it is not among the latest 7.
- Delete only expired manifests that fall outside both rules.
- Delete a content-addressed media object only when no retained manifest references it and its R2 LastModified age is at least 30 days.
- Preserve all unknown object paths, recent objects, and objects referenced by retained manifests.
- If there are no valid manifests, the planner produces no deletion candidates.
- If any retained manifest references a missing, wrong-sized, or wrong-content-type object, pruning is blocked.

The minimum age cannot be set below 7 days. The workflow defaults to 30 days and 7 manifests.

## Implementation

- `server/media-backup-retention.mjs`
  - discovers and validates backup manifests;
  - computes the retained manifest set and referenced content-addressed objects;
  - checks all retained object metadata before generating a plan;
  - creates a deterministic inventory fingerprint and SHA-256 plan identifier;
  - proposes only old unreferenced content-addressed objects and expired manifests;
  - re-reads the inventory immediately before deletion and refuses stale plans;
  - checks each candidate's size and ETag before deletion;
  - confirms absence after each delete, including ambiguous API outcomes.
- `scripts/prune-media-offsite-backups.mjs`
- `.github/workflows/neon-staging-media-backup-retention.yml`
- `server/tests/media-backup-retention.test.mjs`

## Two-phase operation

### 1. Dry run

Dispatch **Plan and prune expired media backups** with:
- retention plan confirmation enabled;
- private bucket confirmation enabled;
- deletion confirmation left false.

The workflow creates a JSON plan and does not delete anything. Review the retained manifests, candidate object paths, byte savings, and projected bucket usage.

### 2. Approved deletion

Only after reviewing the plan, dispatch again with:
- the same minimum age and keep-latest settings;
- retention plan confirmation enabled;
- private bucket confirmation enabled;
- deletion confirmation enabled.

The script requires a separate exact deletion approval token. It then rebuilds the plan from a fresh R2 inventory and compares the SHA-256 plan fingerprint. If the inventory changed, no deletion is performed.

The workflow serializes with the media backup workflow using the same GitHub concurrency group. It deletes content objects before expired manifests, then confirms each candidate is absent. If deletion is ambiguous, a read-only HEAD check determines whether it actually completed. A partial failure is reported and fails the workflow.

## Safety guarantees

- Only the dedicated private `executive-visuals-backups` R2 bucket is targeted.
- No production bucket, Neon source object, database, customer project, or application data is modified.
- No deletion occurs in dry-run mode.
- No deletion occurs without the separate approval input and confirmation token.
- A stale plan is rejected.
- Retained manifest references are checked before pruning.
- Unknown object paths and objects without a valid old LastModified timestamp are preserved.
- The operation does not run automatically or on a schedule.
- The workflow uses the protected GitHub `staging` environment and pinned Cloudflare account.

## Current infrastructure limitation

The connected Cloudflare account currently has no R2 buckets. This PR does not create a bucket, issue credentials, change billing, or run a live prune. Live use requires the owner to create the dedicated private bucket and configure bucket-scoped R2 credentials in the protected `staging` environment.

## Verification

```sh
npm run verify:media-backup-retention
npm run verify:media-backup-audit
npm run verify:media-offsite-backup
npm run verify:batch:01
```
