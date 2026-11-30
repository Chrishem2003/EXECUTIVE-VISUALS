# Clean PostgreSQL staging — schema and role acceptance record

Date: 2026-11-30

## Target

- Neon project: `Executive-Visuals-Staging-Isolated` (`hidden-boat-85273783`)
- Branch: `staging` (`br-rapid-cherry-bemy096c`)
- Endpoint: `ep-floral-bird-bew4kq75`
- Database: `executive_visuals_clean` (database ID `1393057`)
- PostgreSQL: 18.7
- Plan: Free

The legacy `executive_visuals` database remains unchanged. The separate production Neon project and both Render services remain untouched.

## Schema migrations applied

All 14 source-controlled migrations, versions 1 through 14, have been applied to the clean database in version order. Each migration was executed as its own Neon transaction under a transaction-scoped advisory lock. The SHA-256 of the exact source file was recorded in `executive_visuals_meta.schema_migrations`.

The migration runner is also source-controlled in this PR. The live application of the migrations used Neon's transactional SQL execution because a direct connection URL is not available to the current repository tool session; therefore this record does not claim the Node migration runner itself was executed against Neon.

Verified live counts after migration:
- 16 application tables in `executive_visuals`
- 35 application functions
- 14 migration ledger rows
- 3 tables with FORCE ROW LEVEL SECURITY and one owner-scoped policy each:
  - `provider_audio_submissions`
  - `localization_locales`
  - `vector_design_artifacts`

## Role and permission verification

The database already contains the dedicated login roles and their respective NOLOGIN group memberships:
- `executive_visuals_api_login` → `executive_visuals_api`
- `executive_visuals_worker_login` → `executive_visuals_worker`

Migration 0014 grants the minimum runtime RPCs required by the existing application adapters.

Verified using authenticated SQL sessions as each login:
- API login: schema usage, queue enqueue, financial readiness, approval RPCs and safe queued cancellation work.
- Worker login: schema usage, financial readiness, fenced claim/renew/assert, deferral/quarantine/recovery, provider submission state machine, actual-credit settlement and atomic video-job finalization work.
- API cannot execute worker claim/lease/submission/settlement RPCs.
- Worker cannot execute API enqueue/cancel RPCs.
- Neither login has direct SELECT access to core `jobs` or `billing_credit_ledger` tables.
- Both roles have the intended scoped access to Batch 178 tables, protected by forced RLS.

## Tenant-isolation smoke test

A temporary provider-audio row was inserted as the API login with transaction-local `app.owner_id`.
- The matching owner could read the row.
- A different owner saw zero rows.
- The temporary row was deleted immediately afterward.
- A follow-up count verified zero test rows remain.

## Worker smoke test

Using the worker login:
- Fenced claim RPC executed and returned no job (the new database has no jobs).
- Expired-job recovery executed and returned 0.
- A follow-up owner query confirmed 0 jobs, 0 job events and 0 test audio rows.

These are database/role/RLS checks, not a full application execution or provider-generation acceptance test.

## Object storage status

- Neon Object Storage is enabled on the staging branch.
- `executive-visuals-media` exists and is private.
- Read/write scoped credentials exist, including distinct API and worker credential records.

No storage credential secret was read or rotated in this batch. The application's S3 adapter has not yet completed a real upload → private read → checksum verification → delete round-trip against this bucket.

## Still blocked from activation

The canonical Render staging service has not been pointed at this database. No Render environment variables, deploys, restarts, production resources, payment configuration or paid resources were changed.

Remaining acceptance:
1. Run the Node migration runner unit tests and PostgreSQL 17/18 CI workflow successfully.
2. Obtain/use the approved pooled API and worker connection strings without exposing them in source control.
3. Verify the API runtime readiness probe using the API login.
4. Verify the dedicated worker process readiness using the worker login and private storage credentials.
5. Complete the real private-storage round-trip and tenant isolation tests.
6. Exercise a complete staging job lifecycle, including provider sandbox execution, lease renewal/recovery, output publication and authoritative-cost/credit settlement.
7. Complete backup/restore and operational alert acceptance.

Do not connect the canonical Render staging service until these gates pass. Do not merge this PR or modify production as part of this acceptance work.

## Runtime role identity and CI status update

The application runtime now selects the expected database role explicitly:
- API service expects `executive_visuals_api_login`.
- Dedicated worker service expects `executive_visuals_worker_login`.

This fixes a worker startup identity mismatch where the shared runtime previously validated the worker's dedicated URL as if it were the API role. Unit coverage now checks both identity selection and worker-runtime composition.

The corrected PostgreSQL 17/18 fresh-install workflow has passed all migration-runner, role-grant, schema verification, RLS metadata, and idempotent-rerun steps on PostgreSQL 17. PostgreSQL 18 is still running at the time of this update. An earlier run failed only because the workflow queried a nonexistent `pg_tables.forcerowsecurity` column; the workflow now reads `pg_class.relforcerowsecurity`.
