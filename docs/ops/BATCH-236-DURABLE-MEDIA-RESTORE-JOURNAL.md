# Batch 236 — Durable interrupted media restore recovery

## Objective

Make the manually approved Neon-staging media restore recoverable after a runner interruption, not only after a JavaScript exception that allows in-process rollback to run.

## Implemented

- Pin a caller-generated restore UUID before the manual restore starts. The journal path is deterministic from that UUID and the immutable backup ID: `<restore-id>/<backup-id>/restore-journal.json`.
- Persist a private, SHA-256 read-back-verified write-ahead journal to the same independent Cloudflare R2 backup bucket before the first destination mutation.
- Record each destination write intent before upload and record its verified completion afterward.
- Before any overwrite, copy the original destination bytes to a run-scoped private R2 snapshot object and verify its byte count, SHA-256 and media type.
- Enforce an 8,000,000,000-byte backup-bucket ceiling and reserve 64 MiB for journal growth before accepting rollback snapshots.
- Update the journal after each rollback operation. A journal that cannot be advanced is treated as unconfirmed recovery evidence.
- Add a manual-only protected recovery workflow. It derives the exact journal path from the caller-pinned restore UUID and manifest path; a journal SHA-256 from the original receipt is optional because a hard runner interruption may happen before the receipt is uploaded.
- Recovery verifies the journal's own download digest, exact backup/destination identities and original manifest SHA-256 before changing the destination.
- Recovery only removes an object when its bytes match the exact attempted restore. For overwritten objects, it restores the verified original snapshot. If destination bytes match neither the expected new bytes nor the original snapshot, recovery fails closed and does not delete or overwrite them.
- Recovery is idempotent for already restored originals and already absent newly-created objects.

## Operator sequence

1. Generate and retain a UUID before dispatching the restore workflow.
2. Run the existing manual restore workflow with that UUID, exact manifest path and manifest SHA-256.
3. If the restore completes normally, retain its sanitized receipt and offsite journal for audit.
4. If the runner is interrupted, use the same restore UUID, manifest path and manifest SHA-256 in the separate manual recovery workflow. Supply the journal SHA-256 from the restore receipt if available; otherwise leave it blank and let the recovery runner compute it from the private object.
5. Review the recovery artifact. Do not repeat the restore or recovery blindly after an unconfirmed rollback or destination conflict.

## Safety and cost

- Both workflows are `workflow_dispatch` only, require explicit boolean confirmation, run in the protected `staging` environment, and pin the exact Neon staging identity and private R2 backup bucket.
- The backup bucket must already exist and be confirmed private. This batch does not create a bucket, credentials, billing plan, paid service, or cloud resource.
- Durable original-object snapshots consume additional R2 storage and may incur charges. The 8 GB ceiling and 64 MiB reserve are enforced before destination writes; no storage provisioning or live operation was performed.
- No production branch, production bucket, production database, migration, deployment, customer asset or provider generation is touched.
- The connected Cloudflare account previously had no dedicated R2 backup bucket. Therefore the new durable journal and restart-recovery behavior is verified with test adapters only; live provider acceptance remains blocked until the owner provisions and approves the private backup bucket and protected staging credentials.

## Verification

- `npm run verify:media-offsite-restore-transaction`
- `npm run verify:media-offsite-backup`
- `npm run verify:batch:01`

Tests cover journal persistence before the first destination write, exact hash and manifest binding, recovery of interrupted new-object restores, restoration of overwritten originals from offsite snapshots, and fail-closed behavior for unexpected concurrent destination bytes.

## Remaining limitations

This is a durable object-level recovery journal, not an atomic distributed transaction between PostgreSQL and object storage. The full database-plus-media RTO remains unmeasured until a separately approved isolated staging rehearsal restores a selected PostgreSQL recovery point and its corresponding media, validates database-to-object references and tenant ownership, and records total elapsed recovery time.

## Batch 237 coordinated recovery-point identity

Batch 237 optionally binds the immutable media backup manifest, sanitized backup receipt and restore receipt to one caller-generated recovery-point UUID. A restore can require an exact expected UUID and fails before destination writes when it does not match. This is a correlation control only: it does not create an atomic database/object-storage snapshot or prove a common capture timestamp. See [Batch 237 — Coordinated database/media recovery-point identity](BATCH-237-COORDINATED-RECOVERY-POINT-IDENTITY.md).
