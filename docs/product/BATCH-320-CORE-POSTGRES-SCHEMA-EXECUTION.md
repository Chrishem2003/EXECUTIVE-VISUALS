# Batch 320 — Execute the isolated core PostgreSQL schema in CI

## Purpose

PR #1218 already carries the structure-only `executive_visuals_core` schema generated from the 27-table SQLite application database. This batch adds a real disposable PostgreSQL 17 execution gate so CI proves that the SQL parses, creates the expected objects and can be replayed idempotently.

## What the new gate does

1. Starts an ephemeral PostgreSQL 17 service container for this CI job only.
2. Runs the static core-schema contract tests.
3. Applies `server/migrations/postgres/0001-core-application-schema.sql`.
4. Executes `scripts/verify-core-postgres-schema-live.sql` against the running database, checking table count, trigger count, identity columns, foreign keys, migration receipt, case-insensitive email index and compatibility columns.
5. Replays the migration and repeats the live verification to prove idempotent setup.

## What this does not do

- Does not connect to the user's Neon project or canonical Render staging service.
- Does not copy historical SQLite data or alter `DB_FILE`.
- Does not enable RLS, grant runtime roles, switch application repositories or change auth.
- Does not create another queue, asset store, worker or financial ledger.
- Does not deploy to Render, run provider generation, incur paid provider spend or touch production.

## Remaining cutover gates

The schema is still structure-only. Before it can become the application database, the team must design and test tenant-aware RLS/FORCE RLS and least-privilege roles, implement asynchronous repository/transaction boundaries, prove owner/project isolation with negative tests, migrate data only under a separately approved plan, and complete restart, backup/restore and browser acceptance on isolated staging.

## Verification

- `npm run verify:core-postgres-schema`
- New Quality job: `core-postgres-schema` (PostgreSQL 17 disposable service)
- Exact-head full Quality and Release Integration workflows

This batch is a CI proof of schema execution, not a hosted database migration or release approval.
