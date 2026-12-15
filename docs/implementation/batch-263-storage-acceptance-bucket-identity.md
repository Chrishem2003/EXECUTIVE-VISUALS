# Batch 263 — bind private storage acceptance to canonical bucket identity

## Finding

Batch 250 already constrained the staging endpoint host, region and bucket in its command-line configuration validator. The reusable round-trip function nevertheless accepted a caller-supplied bucket label independently of the storage client's actual bucket, and readiness only proved that some private storage endpoint was available. That left the acceptance helper's own API weaker than the guarded CLI entry point.

## Changes

- Require the storage client's configured bucket and the caller's expected bucket to both equal the canonical isolated staging bucket before readiness or writes.
- Require the readiness receipt to identify the expected provider and exact bucket.
- Fail closed before any network call for a mismatched caller/client bucket.
- Fail closed after readiness and before upload if the readiness receipt identifies another bucket.
- Add deterministic regression tests proving the mismatch cases never upload an object.

## Safety

No live staging round-trip was run. No provider calls, object writes/deletes, database writes, migrations, secrets changes, deployments, restarts, production changes, merges or deletions. The manually dispatched workflow remains explicit-confirmation-only.
