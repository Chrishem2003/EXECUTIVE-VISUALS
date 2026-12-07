# Batch 440 — Read-only cloud storage cleanup quarantine administration

## Purpose

Provide an authenticated operator view of unsafe storage-cleanup outbox records that have been quarantined by the Batch 438 dead-letter migration.

## API

- `GET /api/admin/storage-cleanup/quarantine`
- Requires Supabase-authenticated, email-verified user identity; verification is derived from Supabase `email_confirmed_at` / `confirmed_at` claims returned by the authenticated user endpoint.
- Requires an explicit comma-separated `CLOUD_STORAGE_CLEANUP_ADMIN_EMAILS` allowlist.
- Returns only records with `dead_lettered_at IS NOT NULL`.
- Supports bounded keyset pagination and optional quarantine timestamp filters.
- Administrator control centre exposes From/To date-time filters, apply/clear controls and older-record pagination; changing the date range resets the cursor.
- Returns object path, bucket, reason, attempts, last error, creation time and quarantine time for operator diagnosis.
- Exposes no retry, delete, completion or mutation action.

## Runtime gates

- `CLOUD_STORAGE_CLEANUP_ADMIN_API_ENABLED=false` by default.
- Enabling requires `AUTH_MODE=supabase`, server-side Supabase credentials and a non-empty administrator email allowlist.
- Startup readiness verifies the `dead_lettered_at` column exists before the API is enabled.
- The endpoint is rate-limited and fails closed on query or readiness errors.

## Safety

This endpoint is read-only. It does not remove or requeue objects, alter cleanup attempts, mark rows complete, or bypass the existing publication cleanup claim protocol. Quarantined objects require a separately reviewed recovery procedure; the API only exposes evidence for diagnosis.

## Verification

`npm run verify:cloud-storage-cleanup-admin` covers administrator authentication, read-only behavior, quarantine filtering, bounded pagination, timestamp validation, inclusive date-range filtering, migration readiness and storage failure handling. UI contract tests cover safe metadata escaping and date-filter controls.

The API remains disabled unless an operator explicitly configures its environment gates. No hosted migration or deployment is performed by this batch.
