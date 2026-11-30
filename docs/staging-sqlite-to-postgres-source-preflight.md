# Staging SQLite-to-PostgreSQL migration: source preflight

## Why this exists

The Render API still opens `DB_FILE` through `server/db.mjs` and reports
`database: "sqlite"`. The isolated Neon branch currently contains the video
queue/financial and Batch 178 persistence subsystem; that is not a whole-app
database cutover. Do not infer application-data parity from the Neon tables.

Before creating or backfilling application tables in Neon, inspect the exact
SQLite file used by the **canonical staging service**. The source must be read
from a verified staging backup/export, not from production and not from a
developer's unrelated local database.

## Run the read-only inventory

Use Node.js matching the repository engine range:

```sh
node scripts/inspect-sqlite-migration-source.mjs /secure/path/executive-visuals.sqlite > sqlite-source-inventory.json
```

The tool opens SQLite in read-only mode and enables `query_only`. It reports:

- source file size and SHA-256 fingerprint;
- SQLite and schema user versions;
- table/view/trigger counts;
- per-table row counts, column definitions, indexes and foreign keys;
- SQLite quick-check and foreign-key violations.

It does **not** return row values, passwords, session tokens, asset contents,
or other customer data. It does not write to the source database. Keep the
resulting inventory private because table names, row counts and schema metadata
can still reveal operational information.

## Required next migration gates

1. Capture the inventory from a verified staging-only source backup.
2. Reconcile the exact source table set against the application repositories
   and the target PostgreSQL schema; identify every source table, including
   empty tables and legacy/unused tables.
3. Define explicit conversions for SQLite-specific defaults, integer
   autoincrement keys, case-insensitive email uniqueness, JSON text, triggers,
   timestamps, and foreign keys.
4. Preserve Supabase Auth as the identity authority. Never copy password
   hashes or browser/session tokens into Neon. Map rows only through verified
   Supabase auth subjects and explicit ownership reconciliation.
5. Backfill only into an isolated target namespace/branch. Compare per-table
   row counts and deterministic checksums, validate foreign keys, and test
   cross-tenant access with the least-privilege API role.
6. Switch staging repositories only after parity, backup/restore, restart and
   redeploy-persistence tests pass. Keep production unchanged until a separate
   reviewed release decision.

## Current boundary

This preflight is an enabling migration-safety step, not a data migration and
not a cutover. It creates no Neon resources, applies no schema changes, and
does not enable paid providers, workers, or generation.
