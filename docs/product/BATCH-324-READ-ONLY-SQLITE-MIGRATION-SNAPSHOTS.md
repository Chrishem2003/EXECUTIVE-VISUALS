# Batch 324 — Read-only SQLite migration snapshots

## Customer/data safety outcome

The migration pipeline now has a deterministic, checksummed snapshot format for the existing SQLite application database. It reads the source in SQLite read-only mode and never modifies the source database.

## Snapshot contents

- Every non-internal application table, with columns and primary-key metadata.
- Foreign-key dependency metadata and a topologically sorted import order.
- Stable row ordering by primary key (or rowid when no primary key exists).
- One JSON Lines file per table.
- SHA-256 digest and byte/row counts for every table.
- A schema fingerprint covering table, index and trigger definitions.
- Private output directory/file permissions where supported.

SQLite BLOB and BigInt values use explicit tagged representations rather than being silently coerced.

## Commands

The functions are available from `scripts/core-postgres-snapshot.mjs`:

- `exportCorePostgresSnapshot({ sourcePath, outputDirectory })`
- `verifyCorePostgresSnapshot(directory)`
- `buildCorePostgresImportPlan(directory)`

Run the focused test suite:

```sh
npm run verify:core-postgres-snapshot
```

The suite is included in full product verification.

## Safety boundary

The import plan is explicitly dry-run-only. It verifies file hashes, row shapes, table counts and the dependency order, and reports the planned work without contacting a database or writing any data.

No source database was read from Render, no SQLite backup was assumed to exist, no hosted Neon endpoint was contacted, no customer data was exported, and no import or cutover was performed.

## Next batch

Batch 325 adds an approval-gated importer for empty isolated staging schemas, with column/type compatibility checks, explicit target-host allowlisting, transactional rollback, in-flight hash verification, row-count checks and identity-sequence repair. A separate human-approved backup/restore rehearsal is still required before any real customer data is copied.
