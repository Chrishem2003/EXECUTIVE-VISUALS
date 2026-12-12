# Batch 286 — bind private-output cleanup receipts to the exact asset

## Change

The transformation worker no longer treats an unbound `cleanupPending: true` response as proof that a private output has been safely handed to the cleanup outbox.

A cleanup receipt must identify an asset ID present in the exact provider output's `privateObjects`, confirm the asset has been tombstoned (`deleted: true`), and then prove either physical removal (`storageRemoved: true`) or durable asynchronous cleanup (`cleanupPending: true`).

This matches the Aleph 2.0 dependency's soft-delete contract and prevents a generic or stale cleanup response from satisfying the worker's output-cleanup gate.

## Regression coverage

- Rejects missing or mismatched asset identity.
- Rejects pending cleanup without a tombstone.
- Rejects tombstones with neither physical removal nor durable pending cleanup.
- Accepts a correctly bound tombstone with durable cleanup pending.
- Accepts immediate physical removal only for the exact output asset.

## Safety

Feature-branch source, tests and documentation only. No provider calls, storage writes/deletes, database writes, migrations, secrets, billing changes, paid infrastructure, deployments, production changes, merges or deletions.