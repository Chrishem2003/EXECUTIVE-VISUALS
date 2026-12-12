# Batch 185 — Dedicated Neon dubbing webhook worker runtime

## Delivered

Adds a separately gated, long-lived worker runtime for the signed ElevenLabs Dubbing v2 webhook inbox.

- Composes the Neon inbox repository and lease-fenced webhook worker against the already selected isolated staging PostgreSQL pool.
- Uses the existing single-flight worker process loop with bounded polling, retry backoff, shutdown and operational status.
- Exposes explicit readiness, start, stop and close operations.
- Requires every inbox/tenant-target table and RPC readiness check to pass before the process can claim events.
- Uses a dedicated worker identity distinct from the video worker identity.
- Integrates with the existing Neon staging runtime and dedicated worker process; shutdown stops the dubbing loop before closing the database pool.
- Emits worker lifecycle events tagged with the subsystem and worker identity.
- Keeps the feature disabled unless `ELEVENLABS_DUBBING_WEBHOOK_WORKER_ENABLED=true`.

## Mandatory governed adapter composition

The runtime deliberately does not construct a permissive ElevenLabs adapter or bypass provider governance. When the worker flag is enabled, the staging composition must supply `createDubbingWebhookAudioAdapter`. The factory receives the isolated staging environment, PostgreSQL pool, private storage, financial ledger, customer-credit ledger, Batch 178 repositories, dedicated worker identity and fetch implementation.

The returned adapter must be the fully governed `provider: "elevenlabs"` adapter and must provide the real authorization/reservation, voice-consent, private audio ingestion, durable dubbing task, provider status, actual-cost settlement and reservation-release dependencies. If the factory or adapter is absent, startup fails closed before any webhook event is claimed.

The current CLI entrypoint accepts this factory as an injected composition dependency; it does not yet ship a default ElevenLabs financial/storage adapter factory. Therefore this PR delivers the worker lifecycle and integration seam, not an activated staging worker or a completed provider end-to-end run.

## Recovery semantics

The inbox migration's claim RPC uses `FOR UPDATE SKIP LOCKED` and reclaims both due queued events and processing events whose lease has expired. The worker's `recoverExpired` method intentionally returns zero because reclamation is atomic in the next claim transaction; it does not perform a separate unsafe sweep.

The separate dubbing-task completion claim remains an integration risk: the existing task row transitions to `processing` without its own expiry lease. A process crash after that claim can leave the task requiring manual reconciliation even after the inbox lease expires. This must be resolved with a task-level completion lease and resumable private-output/settlement checkpoints before unattended staging acceptance.

## Verification

```sh
npm run verify:neon-dubbing-worker
```

The suite covers worker runtime composition without network activity, missing-schema readiness, process start/stop, adapter and identity requirements, dedicated process startup gates, and the existing inbox repository/worker contract.

The full `verify:neon-postgres` suite includes the new focused verification command. CI must pass on the exact PR head before this batch is considered verified.

## Safety

- No database migration is applied.
- No provider API request or paid generation is made by tests.
- No secrets, rate cards, voice-consent records or provider webhook IDs are added.
- No Render service, environment variable, database branch, storage bucket or production resource is changed.
- No webhook worker starts unless its explicit feature flag, injected governed adapter and database readiness all pass.
- No production deployment or historical data modification.
