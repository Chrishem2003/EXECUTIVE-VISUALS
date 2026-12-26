# Batch 379 — worker recovery lifecycle fencing

## Problem
The cloud worker supervisor ran expired-job recovery on a fixed interval but did not serialize overlapping recovery sweeps. If a database recovery RPC took longer than its interval, another sweep could begin while the first was still active. Shutdown also waited for processing and maintenance work but did not wait for an active recovery sweep to finish.

The database lease and fencing rules remain authoritative, but overlapping sweeps create avoidable load and make shutdown lifecycle less deterministic.

## Implementation
- Add a recovery-in-progress guard so only one expired-job sweep can run at a time per supervisor process.
- Track the active recovery promise.
- Drain active recovery during graceful shutdown after stopping all timers.
- Inject timer adapters with production defaults so timer-driven lifecycle behavior can be tested deterministically.
- Keep worker-family recovery parallel within one sweep using Promise.allSettled, preserving independent failure handling.
- Keep the existing recovery limit and cadence validation.

## Regression coverage
- A second recovery timer tick while a sweep is unresolved is ignored.
- Shutdown remains pending until the active recovery sweep resolves.
- The recovery timer is cleared on shutdown.
- Invalid timer adapters are rejected.

## Verification
The existing `verify:cloud-queue` and `verify:cloud-video-generation` commands already execute `server/tests/cloud-worker-process.test.mjs`. Run the focused test with:

```sh
node --test server/tests/cloud-worker-process.test.mjs
```

## Safety
No database schema, queue RPC, provider billing, customer credits, storage object or production service is changed. This is process-local concurrency and lifecycle hardening; database lease tokens remain the source of truth for job ownership.
