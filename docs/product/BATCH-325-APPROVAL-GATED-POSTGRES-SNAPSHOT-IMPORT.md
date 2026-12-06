# Batch 325 — Approval-gated empty-staging PostgreSQL snapshot import

## Capability

The checksummed SQLite snapshot pipeline now has an importer for a separately approved, empty isolated staging schema. It imports rows in foreign-key dependency order, handles nullable self-references (such as asset derivatives) in a two-pass insert/update, checks the target schema's columns and compatible PostgreSQL types, enforces target emptiness, verifies every table's hash again while importing, checks row counts, repairs PostgreSQL identity sequences and commits as one transaction.

## Guardrails

Execution requires all of the following:

- Explicit function approval (`approval: true`) or CLI `--execute`.
- `CORE_POSTGRES_IMPORT_APPROVED=true`.
- `CORE_POSTGRES_IMPORT_TARGET=isolated-staging`.
- A TLS-enabled direct Neon URL (pooler endpoints are rejected).
- `CORE_POSTGRES_IMPORT_ALLOWED_HOST` exactly matching the URL hostname.
- A verified snapshot and a target schema whose mapped tables are all empty.

The CLI hardcodes the destination schema to `executive_visuals_core`. The importer begins its transaction before inspecting target data, disables row-security filtering locally (so hidden rows fail closed), then acquires access-exclusive locks on every mapped target table in deterministic order before checking that all are empty. Competing import attempts therefore serialize: the second attempt sees the first attempt's committed rows and refuses to proceed. The importer never truncates, deletes or updates pre-existing target rows. A failed row, hash, type, constraint or count check rolls back the transaction. Re-running against a populated schema is refused.

## Commands

Export a local SQLite database into a new private directory:

```sh
node scripts/core-postgres-snapshot.mjs export --source ./data/executive-visuals.sqlite --out ./secure-migration-snapshot
```

Verify the snapshot or view the import plan without contacting PostgreSQL:

```sh
node scripts/core-postgres-snapshot.mjs verify --snapshot ./secure-migration-snapshot
node scripts/core-postgres-snapshot.mjs import --snapshot ./secure-migration-snapshot
```

The import plan is dry-run-only unless `--execute` is supplied and every environment gate is configured.

## CI

The core PostgreSQL 17 workflow creates a disposable temporary schema and tests the actual importer, including row preservation, foreign-key order, identity sequence repair, and refusal to re-import into a non-empty schema. This test uses only the ephemeral CI database.

## Not performed

No Render or local customer database was exported. No actual customer snapshot was generated. No hosted Neon branch or Render environment was changed. The importer was not run against the user's staging or production systems. Real data movement still requires explicit owner approval after a verified source backup, exact staging-host confirmation, and a separate backup/restore rehearsal.
