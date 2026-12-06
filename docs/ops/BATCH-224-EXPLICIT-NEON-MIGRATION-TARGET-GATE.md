# Batch 224 — Explicit Neon migration target gate

## Problem

The shared migration runner already provides numbered migration ordering, advisory locking, transactional application and immutable checksum checks. However, its command-line entry point accepted any PostgreSQL connection URL. A mistaken environment variable could therefore point the migration runner at the wrong remote database.

## Implemented

- The CLI validates the target before creating a PostgreSQL pool or opening a connection.
- Disposable local PostgreSQL is permitted only when `CI=true`.
- Every remote migration requires:
  - `NEON_MIGRATION_TARGET=isolated-staging`
  - `NEON_MIGRATION_CONFIRMATION=APPLY_ISOLATED_STAGING`
  - Exact project ID `hidden-boat-85273783`
  - Exact branch ID `br-rapid-cherry-bemy096c`
  - Exact endpoint ID `ep-floral-bird-bew4kq75`
  - Exact branch name `staging`
  - Exact database name `executive_visuals`
  - Direct (non-pooler) Neon endpoint in `us-east-2`
  - TLS mode `sslmode=require`
- The separate production-capable project `dawn-credit-96457353` and its production branch are not accepted.
- The existing migration checksum, advisory lock, transaction and ordered ledger behavior remains unchanged.
- Added regression coverage for CI-local, exact staging, missing confirmation, wrong project/branch/endpoint/database, pooler and TLS downgrade.
- Added the migration-target contract test to Batch 01 verification.

## Remote isolated staging invocation

Set the following non-secret target confirmation values in the isolated staging environment, and provide the direct staging connection string through `DATABASE_URL_UNPOOLED`:

```sh
NEON_MIGRATION_TARGET=isolated-staging
NEON_MIGRATION_CONFIRMATION=APPLY_ISOLATED_STAGING
NEON_STAGING_PROJECT_ID=hidden-boat-85273783
NEON_STAGING_BRANCH_ID=br-rapid-cherry-bemy096c
NEON_STAGING_ENDPOINT_ID=ep-floral-bird-bew4kq75
NEON_STAGING_BRANCH_NAME=staging
NEON_STAGING_DATABASE_NAME=executive_visuals
DATABASE_URL_UNPOOLED=<direct TLS-required isolated staging URL>
node scripts/apply-neon-postgres-migrations.mjs
```

Do not store connection strings in source control, workflow logs or PR comments. Use a protected GitHub Environment secret or the approved operator secret manager.

## Important scope boundary

This change does not run migrations against the live staging database. It adds a pre-connection target gate and tests it against mocked URLs; the existing disposable PostgreSQL 17/18 integration workflows remain the execution validation. A separately approved live staging migration run is still required before claiming hosted migration acceptance.

## Safety

- No database connection was opened by this change.
- No DDL, DML, migration, branch or credential was changed.
- No production database URL is accepted by the remote migration guard.
- No paid service, deployment or infrastructure was provisioned.

## Verification

```sh
npm run verify:neon-migration-target
```
