# Batch 235 — Transactional media restore safety

## Purpose

Batch 235 hardens the Batch 232 independent media restore path so a failed or interrupted restore does not silently leave a partially restored staging media library. It is an object-level recovery improvement, not a claim that the complete PostgreSQL-and-media RTO has been measured.

## Implemented

- Full backup-object preflight: every selected backup object is downloaded into a private temporary directory and checked for byte count, SHA-256, and content type before the first destination write.
- Destination conflict preflight: existing matching objects are skipped; conflicting objects fail before writes unless the independent overwrite approval is enabled.
- Overwrite snapshots: when overwrite is approved, the original destination bytes are downloaded and verified against a stable ETag/size observation before any publication begins.
- Write journal: each attempted write is journaled before the network call so an ambiguous response after a successful upload is included in rollback.
- Reverse-order rollback: new objects are removed and confirmed absent; overwritten objects are restored from the verified original snapshot and checked by size, SHA-256, and content type.
- Sanitized failure evidence: the restore runner writes a failure receipt containing status, safe error code, attempted-write count, and rollback confirmation. No credentials, presigned URLs, or object contents are included.
- Success receipt: records start/completion timestamps, elapsed seconds, restored/skipped/overwritten counts, byte count, and the verification method.
- Manual workflow branch allowlist includes this reviewed Batch 235 branch and retains protected staging, explicit dispatch confirmation, pinned manifest SHA-256, private-bucket confirmation, and overwrite default false.

## Failure semantics

- preflight_failed_no_writes: no destination writes were attempted.
- failed_rolled_back: restore failed after one or more attempted writes and every rollback operation was verified.
- rollback_unconfirmed: at least one rollback operation could not be confirmed. Treat this as an operator incident; do not rerun blindly.
- verified: every requested object is either restored and read-back verified or already identical and safely skipped.

An upload response can be ambiguous. The write journal is updated before upload so a timeout after a server-side write is still compensated. If rollback cannot be confirmed, the runner returns a non-success code and preserves a sanitized failure receipt.

## Safety boundaries

- Only the approved staging destination identity in the protected staging environment is accepted by the runner.
- The backup source must match the exact provider and bucket identity embedded in the SHA-256-pinned manifest.
- The default overwrite setting remains false. Overwrite requires a second, separate confirmation.
- No production bucket, production branch, database migration, production deployment, paid service, new credential, or credential rotation is performed.
- The live restore workflow remains manual-only and is not executed by CI.
- No live restore was performed as part of this batch. The connected Cloudflare account had no dedicated R2 backup bucket at the last read-only inspection, so live independent backup and restore evidence remains unavailable.
- The connected Neon staging bucket is private and empty at the latest read-only inspection. No customer media was written or deleted.

## Verification

    npm run verify:media-offsite-backup
    npm run verify:media-offsite-restore-transaction
    npm run verify:batch:01

The automated tests cover full preflight before writes, ambiguous upload failure after a successful write, reverse-order cleanup of new objects, restoration of overwritten original bytes, and sanitized failure evidence. Passing tests establish implementation behavior against test adapters only. A manually approved live backup and restore are still required to establish provider-level evidence.

## Remaining launch gate

Batch 235 does not establish complete recovery time. A future end-to-end rehearsal must restore a selected PostgreSQL recovery point and its corresponding media into isolated staging, verify database-to-object references and tenant ownership, and record the complete elapsed recovery duration. Database PITR and object-store backup remain distinct recovery controls.


## Batch 236 interruption-recovery extension

Batch 236 adds a private offsite write-ahead journal and verified original-object snapshots. Each restore write intent is persisted before the destination upload, and a separate manual staging workflow can reverse an interrupted write after the original runner is gone. Recovery only removes exact attempted bytes or restores an independently verified original snapshot; unexpected concurrent bytes are never overwritten or deleted. This extension is documented in [Batch 236 — Durable interrupted media restore recovery](BATCH-236-DURABLE-MEDIA-RESTORE-JOURNAL.md).

The journal and snapshots consume additional backup-bucket storage. A hard 8 GB bucket ceiling and 64 MiB journal reserve are enforced. This does not establish atomic PostgreSQL-plus-media recovery or a measured end-to-end RTO.

## Batch 237 coordinated recovery-point identity

Batch 237 optionally binds the immutable media backup manifest, sanitized backup receipt and restore receipt to one caller-generated recovery-point UUID. A restore can require an exact expected UUID and fails before destination writes when it does not match. This is a correlation control only: it does not create an atomic database/object-storage snapshot or prove a common capture timestamp. See [Batch 237 — Coordinated database/media recovery-point identity](BATCH-237-COORDINATED-RECOVERY-POINT-IDENTITY.md).
