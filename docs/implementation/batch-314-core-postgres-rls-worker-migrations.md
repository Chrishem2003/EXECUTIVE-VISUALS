# Batch 314 — guarded core PostgreSQL migrations

## Included

This batch brings the core application schema forward from the already-present 0001 foundation:

- 0002: transaction-local actor identity, project/member/workspace row-level security, immutable tenant scope and restricted migration-ledger access.
- 0002a: a dedicated `ev_core_app` NOLOGIN/NOBYPASSRLS role, schema/table/sequence/function grants, and a protected migration ledger. The runner grants this group role to a separately verified non-owner runtime login.
- 0003: large-media-safe BIGINT columns, runtime indexes and append-only model-usage policies.
- 0004: durable worker claim/renew/assert/settle/recovery/cancellation functions with lease-token fencing.
- A deterministic migration runner with SHA-256 plan output and explicit staging target allowlisting.
- Static regression tests for tenant RLS, worker lease fencing, migration ordering and target validation.

## Migration runner safety

`node scripts/apply-core-postgres-migrations.mjs` is a dry run. It prints migration names and SHA-256 checksums and does not open a database connection.

Applying requires all of the following:

1. Explicit `--apply`.
2. `CORE_POSTGRES_MIGRATION_TARGET=staging`.
3. `CORE_POSTGRES_MIGRATION_CONFIRM=APPLY_TO_ISOLATED_STAGING`.
4. A dedicated migration URL using TLS and a Neon pooled endpoint.
5. Exact hostname, branch-slug and database allowlist values.

The script is pinned in code to the approved isolated Neon staging branch slug `rapid-cherry-bemy096c` and refuses other branch slugs, hostname mismatches, database mismatches and non-TLS URLs. It also refuses a runtime login that is a superuser, BYPASSRLS role, non-inheriting role, or owner of core schema objects. It verifies each migration's version marker after execution and skips versions already recorded in the core schema ledger.

## Explicitly not performed

- No database migration was run by this change.
- No Neon branch, database, role or secret was modified.
- No SQLite data was copied or deleted.
- No Render environment variable was changed.
- No application-wide PostgreSQL cutover was enabled.
- No worker, provider, billing or customer credit execution gate was enabled.

## Required acceptance before applying

Before an operator runs `--apply`, independently confirm the exact Neon hostname and branch slug from the Neon console, confirm the dedicated migration role and required schema/table grants, take and verify a restorable staging backup, and review the migration plan output. After applying, test owner/editor/reviewer/viewer and cross-tenant denial with the actual non-owner application role. The Render runtime must not connect as the schema owner or a BYPASSRLS role.

This migration set is a prerequisite for the gated API composition, not the final SQLite-to-PostgreSQL cutover. Application-wide dual-run, reconciliation, restore rehearsal and rollback remain separate release gates.
