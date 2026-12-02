# Batch 237 — Coordinated database/media recovery-point identity

## Problem

PostgreSQL recovery and object-storage recovery are separate systems. A successful Neon snapshot/PITR operation and a successful media restore do not, by themselves, prove that both stores represent the same application recovery point. Batch 236 makes media restore interruption-safe, but its receipt did not carry a correlation identity that could be matched to a separately captured database recovery point.

## Implemented

- Add an optional caller-generated UUID `recoveryPointId` to the immutable media backup manifest.
- Include that UUID in the sanitized backup receipt.
- Preserve the identity when restoring media and include it in the restore receipt.
- Persist the identity in the durable offsite restore journal and enforce the same expected-ID check during interrupted-run recovery.
- Add an optional expected recovery-point UUID to the restore API and protected manual restore workflow.
- When an expected UUID is supplied, validate it and compare it with the immutable manifest before any destination mutation. A mismatch fails closed with `MEDIA_RECOVERY_POINT_ID_MISMATCH`.
- Keep routine media-only backups compatible: the UUID is optional unless the operator is explicitly coordinating a database/media recovery point.
- Add tests for matching IDs, mismatches with zero destination writes, malformed UUIDs, and workflow/environment validation.


### Interrupted-run recovery

When the original restore runner stops, the separate recovery workflow accepts the same optional `expected_recovery_point_id`. The journal must contain that exact UUID before recovery can mutate the destination. A mismatch returns `MEDIA_RECOVERY_POINT_ID_MISMATCH`; the recovery runner does not delete or overwrite destination objects.

## Operator protocol for a coordinated drill

1. Agree on a recovery checkpoint with the staging database and media operations paused or otherwise quiesced under an approved maintenance window.
2. Generate one UUID and record it in the recovery-drill evidence log before either store is captured.
3. Capture the Neon PostgreSQL snapshot/recovery point using the supported Neon console/API procedure. Record its immutable snapshot ID and the database timestamp/LSN or PITR timestamp supplied by Neon. This batch does not create or restore Neon snapshots.
4. Dispatch the manual staging media backup and supply the same UUID in `recovery_point_id`.
5. Retain the media backup receipt, manifest path, manifest SHA-256 and recovery-point UUID.
6. During a separately approved isolated restore drill, provide the same UUID as `expected_recovery_point_id`. The media restore runner refuses a manifest with a different or missing identity before it writes to the destination.
7. Separately verify PostgreSQL integrity, tenant ownership, media-reference reachability and application smoke tests. Record the measured end-to-end RTO only after both stores are restored and the application has passed those checks.

## Important limitation

The UUID is a correlation and fail-closed selection control. It does **not** make Neon PostgreSQL and Cloudflare R2 a distributed transaction, prove identical capture timestamps, or replace a write-quiescence/checkpoint procedure. If database writes or media writes continue between captures, the operator must not describe the pair as transactionally consistent. A full coordinated restore drill and database-to-object reference audit are still required before a recovery-time objective or launch-readiness claim can be made.

## Safety and cost

- Existing backup and restore paths remain manual-only, staging-only and protected by the `staging` GitHub environment.
- No database snapshot, branch, bucket, credential, paid resource, deployment, migration, production asset or live restore was created or changed.
- The R2 bucket must already exist and be verified private. The current connected Cloudflare account previously had no dedicated backup bucket; live provider acceptance remains blocked until the owner provisions and approves it.
- No automatic provider generation, object deletion, overwrite or production action is introduced.

## Verification

```sh
node --test server/tests/media-offsite-backup.test.mjs
npm run verify:media-offsite-backup
npm run verify:batch:01
```
