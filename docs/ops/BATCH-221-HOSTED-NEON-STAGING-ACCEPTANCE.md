# Batch 221 — hosted Neon staging acceptance

## Purpose

Provide a manual, read-only acceptance check against the exact isolated Neon staging database approved by Batch 220. This closes the gap between disposable PostgreSQL CI and a real hosted staging connection without applying migrations, changing infrastructure, or enabling provider execution.

## GitHub environment configuration

Configure these values in the repository's **staging** environment:

### Variables

- `NEON_STAGING_PROJECT_ID` = `hidden-boat-85273783`
- `NEON_STAGING_BRANCH_ID` = `br-rapid-cherry-bemy096c`
- `NEON_STAGING_ENDPOINT_ID` = `ep-floral-bird-bew4kq75`

### Secret

- `NEON_DATABASE_URL` = the pooled connection string for database `executive_visuals`, using the dedicated `executive_visuals_api_login` role and TLS. Obtain it from the approved isolated Neon project's connection details. Never paste it into an issue, PR, workflow input, commit, or chat.

Do not use credentials or endpoints from the separate `Executive-Visuals Pro` project.

## Running acceptance

1. Open GitHub Actions → **Hosted Neon staging acceptance**.
2. Select **Run workflow** on the Batch 221 branch.
3. Confirm the read-only acceptance input.
4. Review the job summary and sanitized result.

The workflow checks the exact Batch 220 identity tuple before creating a PostgreSQL connection. It then verifies the live database name, API role, PostgreSQL major version, primary status, restricted role attributes, application schema, migration ledger, migration-ledger presence, and RLS-enabled tables.

## Safety boundary

- Read-only SQL only; no DDL, DML, migrations, storage writes, or provider calls.
- Uses the GitHub `staging` environment and its protected secrets.
- The connection URL and password are never printed.
- Pool is closed on success and failure.
- This acceptance does not prove private Object Storage round-trip, Supabase JWT/RLS HTTP acceptance, worker liveness, backup restore, alert delivery, or billing webhook acceptance. Those remain separate gates.

## Local tests

```sh
npm run verify:neon-staging-hosted
```
