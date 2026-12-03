# Neon workflow asset cleanup worker

Batch 254 adds a bounded, lease-fenced cleanup loop for cancelled uploads and upload reservations that expired before completion.

## Safety model

- Cleanup is disabled unless `NEON_WORKFLOW_ASSET_CLEANUP_WORKER_ENABLED=true` is explicitly set on the isolated Neon staging worker process.
- The worker uses the dedicated `executive_visuals_worker_login` database role and the worker's separately configured private-storage credentials.
- The API login cannot execute cleanup claim, completion, or retry RPCs. The worker login receives only those narrow SECURITY DEFINER RPCs and has no direct SELECT or DELETE privilege on the upload-intent table.
- PostgreSQL claims use `FOR UPDATE SKIP LOCKED`, a fresh random lease token, a bounded lease expiry, and a monotonically increasing attempt count.
- Expired leases are reclaimed by the next atomic claim. Every completion or retry is fenced by the exact worker ID and lease token.
- A registered asset ID is excluded from cleanup both at claim time and again when cleanup completion is committed.
- Object deletion is idempotent. Storage failures are recorded as retryable state; an object is never marked cleaned before storage acknowledges deletion. Retries are capped at 100 attempts; exhausted intents remain visible in a terminal `exhausted` state.
- The authenticated API cancellation route only transitions an uncompleted upload intent to durable `cancelled`/`pending` cleanup state. It never deletes the object inline; only a worker holding the current lease token may remove the object and acknowledge completion.
- The worker logs asset IDs and bounded error codes, not signed URLs, credentials, or object paths.

## Required migration order

1. Apply `0021_workflow_asset_upload_intents.sql`.
2. Apply `0022_workflow_asset_upload_cleanup_worker.sql`.
3. Verify worker-only RPC privileges and run `scripts/neon-workflow-asset-cleanup-postgres-integration.sql`.

Hosted migrations are not applied by this code change. The disposable PostgreSQL CI fixture applies both migrations in order.

## Worker configuration

Set the enable flag only on the separate isolated staging worker service after its database role, private bucket, credentials, and migration state are verified:

- `NEON_WORKFLOW_ASSET_CLEANUP_WORKER_ENABLED=true`
- `NEON_WORKFLOW_ASSET_CLEANUP_IDLE_POLL_MS=60000` (1 second to 1 hour)
- `NEON_WORKFLOW_ASSET_CLEANUP_ACTIVE_POLL_MS=500` (100 ms to 10 seconds)
- `NEON_WORKFLOW_ASSET_CLEANUP_RECOVERY_INTERVAL_MS=60000` (1 second to 1 day)
- `NEON_WORKFLOW_ASSET_CLEANUP_RECOVERY_LIMIT=100` (1 to 1000)

The worker inherits the dedicated `NEON_WORKER_DATABASE_URL` and `NEON_WORKER_STORAGE_*` values from the existing isolated staging worker configuration. It must not reuse the API database URL or API storage keys.

## Verification

Run `npm run verify:workflow-assets`. CI additionally applies the additive migration to a disposable PostgreSQL database and exercises cancellation, expiry, stale-lease rejection, retry, completion, and role privileges.

This worker is not a malware scanner and does not enable browser uploads, provider execution, production deployment, or destructive production cleanup.
