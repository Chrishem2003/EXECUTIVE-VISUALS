# Core PostgreSQL migration foundation

## Purpose

This batch adds a PostgreSQL-native, isolated schema for the 27 tables owned by the synchronous SQLite application database in `server/db.mjs`. It is a foundation for a staged data migration and async repository cutover; it is not a database switch.

The schema is named `executive_visuals_core` so it cannot collide with the existing `executive_visuals` schema that currently hosts Neon workflow, asset and financial subsystems.

## Included

- 27 application tables, including users, sessions, projects, project memberships, assets, workflows, jobs, workflow runs, reviews, evidence, creative artifacts, audit events, and remediation history
- 36 source indexes plus case-insensitive email uniqueness
- PostgreSQL identity columns for SQLite autoincrement event IDs
- PostgreSQL-compatible UTC timestamp text defaults
- PostgreSQL trigger functions preserving append-only campaign packs, creative artifacts, evidence events, evidence records and graph snapshots
- `reviews.asset_sha256` and the current job lease columns, which are added by the SQLite compatibility checks after the original base DDL

## Deliberate non-actions

- Does not run against the hosted Neon branch
- Does not copy or delete user data
- Does not change `DATABASE_URL` or `DB_FILE`
- Does not switch the application from `node:sqlite`
- Does not alter the existing Neon workflow/financial schema
- Does not enable RLS or grant application roles
- Does not enable billing, generation providers, or workers

The core server currently uses synchronous `DatabaseSync` and `db.prepare(...).get/all/run` throughout request handlers. The `pg` driver is asynchronous. A safe cutover therefore requires async repository refactoring and transaction-scoped user identity/RLS enforcement; adding a PostgreSQL URL alone is not sufficient.

## Validation

Run `npm run verify:core-postgres-schema` and the full product verification suite.

Before any staging cutover, add:
1. A PostgreSQL migration execution test against a disposable PostgreSQL 17/18 database
2. Data export/import with deterministic row counts and SHA-256 manifests
3. Sequence and foreign-key validation
4. Tenant isolation tests using the real application database role
5. Async repository coverage for authentication, projects, assets, jobs, workflow runs, reviews and audit history
6. Backup/restore exercise and dual-read comparison before the staging cutover

## Runtime connection policy

Use the Neon pooled endpoint for normal application transactions and a direct endpoint only for migration/administrative operations that require it. Keep pool size conservative and account for all app and worker instances. Do not enable transaction pooling for code that relies on session-level state.
