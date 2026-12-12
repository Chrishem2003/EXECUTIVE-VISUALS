# Batch 287 — fail closed when private cleanup outbox enqueue fails

## Finding

The cloud asset repository can safely tombstone an asset but fail to persist the asynchronous object-removal record. In that case it reports `cleanupPending: true` together with `cleanupRecordFailed: true`. The Aleph 2.0 adapter previously forwarded only `cleanupPending`, which could make the worker accept a cleanup handoff that did not exist.

## Change

The Aleph 2.0 adapter now accepts cleanup only when physical removal is confirmed, or when asynchronous cleanup is pending and the repository explicitly did not report an outbox-record failure. Otherwise it raises `VIDEO_TRANSFORM_OUTPUT_CLEANUP_FAILED`.

## Regression coverage

- Cloud asset repository exposes a failed outbox enqueue distinctly from a durable pending cleanup.
- Aleph 2.0 rejects a tombstone whose outbox enqueue failed.
- Aleph 2.0 accepts a pending cleanup only when the repository confirms durable outbox persistence.
- Existing immediate-removal and tenant-scoped cleanup behavior remains covered.

## Safety

Feature-branch code, tests and documentation only. No hosted storage, database, provider, billing, deployment or production operation.