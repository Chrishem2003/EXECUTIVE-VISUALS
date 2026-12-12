# Batch 211 — durable private-output cleanup outbox acceptance

## Scope

Adds an exact regression for the second valid cleanup outcome in the Batch 210 worker contract: a durable cleanup-outbox handoff when object deletion is not synchronous.

## Contract covered

- A confirmed immediate deletion must report `deleted: true` and `storageRemoved: true`.
- A durable cleanup handoff may report `cleanupPending: true` while deletion is asynchronous.
- A response with neither a confirmed deletion nor a durable cleanup handoff is rejected and quarantined.
- QA failure remains terminally blocked; cleanup-outbox acceptance does not convert a failed transformation into success.
- The worker must never mark the transformation successful when visual QA failed.

## Verification

Exact-head Quality, Neon PostgreSQL financial integration, Billing self-service and Financial intelligence workflows must pass. This test uses an injected deterministic receipt and performs no live storage or provider operation.

## Safety

Feature branch and tests only. No provider requests, storage writes/deletes, database writes, migrations, secrets changes, billing mutations, paid infrastructure, Render configuration changes, deployments, restarts, production changes, merges or deletions.
