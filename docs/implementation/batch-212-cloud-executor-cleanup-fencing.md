# Batch 212 — cloud executor cleanup receipt fencing

## Problem

The general cloud transformation executor requested unpublished-output cleanup but trusted any returned object and did not revalidate the queue lease after the cleanup operation. This was weaker than the governed Neon worker cleanup contract.

## Changes

- Revalidate the queue lease after private-output cleanup returns.
- Accept only confirmed synchronous deletion (`deleted: true` and `storageRemoved: true`) or a durable cleanup-outbox handoff (`cleanupPending: true`).
- Fail closed when cleanup returns no confirmed receipt.
- Preserve failed visual QA as terminal failure even when asynchronous cleanup is durably queued.
- Add regression tests for malformed receipts, durable outbox acceptance, and post-cleanup lease loss.

## Verification

Run exact-head Quality, billing, financial intelligence and workflow integration checks. No CI success is implied until reported by GitHub.

## Safety

Feature branch and deterministic tests only. No provider calls, live storage/database writes, migrations, secrets, billing changes, paid infrastructure, Render configuration, deployment, restart, production change, merge or deletion.
