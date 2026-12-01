# Batch 186 — Lease-fenced, recoverable ElevenLabs dubbing completion

## Delivered

This batch closes the task-level crash-recovery gap found while integrating Batch 185's signed webhook inbox worker.

- Adds a dedicated completion worker identity, claim token, lease expiry and bounded attempt counter to durable provider audio submissions.
- Atomically claims new `submitted` tasks and reclaims `processing` tasks only after their prior lease expires.
- Renews the task lease independently of the webhook inbox lease.
- Stops provider/download work when either lease is lost and aborts the in-flight request where supported.
- Persists a private-output checkpoint and asset ID before financial settlement.
- Resumes from the durable output checkpoint after a worker restart without downloading or ingesting the output again.
- Fences terminal `completed`, `failed` and `reconciliation_required` transitions to the current worker/token and unexpired lease.
- Uses the reservation ID as the stable settlement idempotency identity.
- Extends Batch 178 readiness to require the task lease and checkpoint columns.
- Adds unit, migration-contract and disposable PostgreSQL concurrency/tenant-isolation verification.

## Recovery protocol

1. A webhook worker claims its inbox event.
2. The governed audio adapter claims the corresponding owner-scoped dubbing task using a new task token.
3. The worker renews both leases. Losing either lease aborts the operation and prevents the stale worker from acknowledging the inbox event.
4. Provider status is re-read from Dubbing v2. A non-terminal result is retried with bounded backoff; it does not create a second provider job.
5. The completed audio is downloaded only from the validated HTTPS storage host and sent to private ingestion with a deterministic idempotency key.
6. The resulting private asset ID is persisted as `output_ingested` under the task lease.
7. Actual cost is settled against the existing reservation identity.
8. A fenced terminal update marks the task `completed` and the checkpoint `settled`, then clears the lease.

If a process crashes after the output checkpoint, a later worker reclaims the expired task and skips output download/ingestion. If it crashes after settlement but before terminal state persistence, the same reservation identity is settled again and the financial ledger must return its idempotent receipt before the task is finalized.

## Important integration boundary

The private ingestor receives a deterministic `idempotencyKey` for the narrow crash window between private upload and persisting the output checkpoint. The eventual production/staging ElevenLabs composition must honor that key by resolving or reusing the same private asset rather than creating a second asset. The current repository does not yet ship a default ElevenLabs composition factory, so this PR does not activate a live provider worker or claim an end-to-end staging run.

The webhook worker remains behind `ELEVENLABS_DUBBING_WEBHOOK_WORKER_ENABLED=true`, and the injected adapter must provide:
- durable task lookup;
- task claim, renewal, checkpoint and fenced terminal transitions;
- governed provider status access;
- voice-consent and project ownership validation;
- idempotent private output ingestion;
- actual-cost settlement and reservation release.

## Migration

`database/neon/migrations/0018_batch_186_lease_fenced_dubbing_completion.sql` is source-controlled only.

- Adds task lease and checkpoint columns without deleting historical data.
- Preserves already-completed output checkpoints.
- Converts legacy `processing` rows without a task lease into immediately expired synthetic claims so the first new worker can safely reclaim them.
- Adds schema USAGE for the two existing runtime roles; existing owner RLS policies and table grants remain in force.
- Adds an index for expired task-lease recovery.

The migration is applied only to disposable PostgreSQL in CI. It has not been applied to Neon staging or production. Before any separately approved staging application, stop the prior worker process and verify no legacy completion is actively running so an immediately expired synthetic lease cannot race an older worker.

## Verification

```sh
npm run verify:neon-dubbing-worker
npm run verify:neon-postgres
```

The disposable PostgreSQL workflow applies the Batch 178 audio schema and Batch 186 migration, then tests live-lease exclusion, expired-lease reclamation, stale-worker fencing, output checkpoint recovery, terminal finalization and cross-tenant mutation denial.

## Safety

- No live migration or staging secret changes.
- No ElevenLabs provider calls or paid generations in tests.
- No Render service, production deployment, Neon branch or storage bucket changes.
- No provider worker activation.
- No customer credits, rate cards, reservations, or historical output records are deleted.
