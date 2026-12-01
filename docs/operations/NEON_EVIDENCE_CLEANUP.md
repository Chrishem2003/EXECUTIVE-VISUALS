# Neon operator-evidence cleanup worker

Batch 213 adds a durable cleanup outbox for private operator-review evidence whose upload may have reached Neon Object Storage but whose compensation delete failed.

## Safety model

- The API validates and authorizes the operator before it writes an evidence object.
- If verification fails, or registration is confirmed absent, the API attempts an immediate idempotent delete. If the registration RPC response is lost, the API reads the exact evidence receipt back before deciding what to do. A matching committed row is treated as success; an unreadable or conflicting outcome retains the object and raises an explicit ambiguity error rather than deleting an object that may already be referenced.
- If that delete fails, the API persists a cleanup intent through the API-only enqueue RPC. If the intent cannot be persisted, the API returns `VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_CLEANUP_UNRECORDED`; it does not pretend cleanup succeeded.
- Cleanup rows contain only the actor UUID, exact object key, bounded reason, retry state and lease metadata. Direct table access is revoked from API and worker logins.
- The cleanup worker claims one row with `FOR UPDATE SKIP LOCKED`, receives a unique lease token, deletes only the exact actor-scoped operator-evidence key, and completes/fails only while its worker identity and unexpired lease token still match.
- Delete is idempotent (404 is accepted by the Neon storage adapter). A crash after deletion but before completion safely retries the same delete.
- Attempts are bounded (8 by default); transient failures use bounded exponential backoff; exhausted attempts enter `dead_letter`; expired leases are recovered. Every enqueue/claim/delete/retry/dead-letter/recovery is journaled.
- No cleanup worker starts from the web/API process. It is opt-in on the dedicated isolated staging worker.

## Staging rollout

1. Review migration `database/neon/migrations/0030_operator_evidence_cleanup_outbox.sql` and the preceding evidence migration `0029_operator_review_verified_evidence.sql`.
2. Apply migrations only to the approved isolated Neon staging branch after explicit owner approval. The application does not auto-apply migrations.
3. Configure the dedicated worker with its separate `executive_visuals_worker_login` PostgreSQL URL and separate Neon storage credentials. The worker storage credential needs `storage:write` (which includes read and delete); keep API credentials separate. Never put storage secrets in browser variables or commit them.
4. Set `NEON_OPERATOR_EVIDENCE_CLEANUP_WORKER_ENABLED=true` only on the dedicated isolated staging worker service. Keep it unset/false on the API service.
5. Confirm the runtime reports `evidenceCleanup.repository.ready=true`, `evidenceCleanup.workerReady=true`, and the worker is running before relying on automatic reconciliation.
6. Exercise the failure paths in staging: failed PUT after server-side commit, failed immediate DELETE, enqueue retry, worker crash after DELETE, expired lease recovery, repeated DELETE/404, and dead-letter after the configured attempt ceiling.
7. Review cleanup event history and dead-letter rows before promoting anything. No production migration, worker deployment, or production promotion is part of this batch.

## Verification

Run `npm run verify:neon-evidence-cleanup` and the normal product CI suite. The new tests cover API compensation fallback, durable repository contracts, lease fencing, retry scheduling, recovery, and migration privilege boundaries.

## Neon-specific constraints

Neon Object Storage is branch-scoped and uses scoped credentials. Its current lifecycle configuration is not a substitute for this application-owned outbox. Keep the staging endpoint and credentials bound to the approved staging branch; do not reuse production credentials.

## Operational telemetry

The dedicated process emits structured JSON records for the evidence-cleanup worker. Successful lifecycle and recovery events go to standard output; failed cycles and recovery attempts go to standard error. Records use the `neon.operator_evidence_cleanup` component tag and contain bounded status/error fields, not object keys, evidence bytes, credentials, or signed URLs. Route these process logs into the staging log/alert destination and alert on `cycle_failed`, `recovery_failed`, repeated failures, and dead-letter outcomes. The worker remains disabled unless its explicit environment gate and runtime readiness checks pass.
