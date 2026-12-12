# Batch 288 — verify cleanup outbox upsert receipts

## Finding

The cloud asset repository requested `return=representation` when enqueuing asynchronous storage cleanup but previously ignored the returned representation. A successful HTTP response with an empty result or a row for a different object path could therefore be mistaken for a durable cleanup handoff.

## Change

The enqueue helper now requires exactly one returned row with the expected private bucket, exact object path and `completed_at: null`. Any missing, completed or mismatched representation is treated as a failed cleanup-record write. The existing soft-delete response continues to expose `cleanupRecordFailed`, and the Aleph 2.0 adapter rejects that state.

## Regression coverage

- Empty upsert response is not accepted as durable cleanup.
- Mismatched object-path receipt is rejected.
- Valid exact-path pending outbox receipt remains accepted.
- Existing physical-removal and failed-outbox cases remain covered.

## Safety

Feature-branch source, tests and documentation only. No hosted storage, database, provider, billing or production operation.