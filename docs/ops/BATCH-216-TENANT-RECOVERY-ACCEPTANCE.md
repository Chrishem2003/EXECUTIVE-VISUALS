# Batch 216 — tenant isolation and PostgreSQL recovery acceptance

## Scope

This batch adds executable acceptance checks to the disposable PostgreSQL 17/18 CI service. It does not connect to a customer or production database.

## Tenant isolation

### Owner-scoped RLS

scripts/verify-neon-batch178-tenant-rls-postgres.sql runs with the real executive_visuals_api_login role against the Batch 178 tables:

- provider_audio_submissions
- localization_locales
- vector_design_artifacts

The script creates owner-A fixtures, verifies owner-A can read them, switches the same database connection to owner B, and verifies cross-owner reads and updates affect zero rows. It attempts a forged owner-A insert while owner B is active and expects the RLS WITH CHECK policy to reject it. Finally, it clears app.owner_id and verifies an unset context sees no tenant rows. All fixtures are rolled back.

This exercises database policy behavior and pooled-connection tenant-context changes; it is not a substitute for live HTTP authentication and project-membership acceptance.

### Workflow asset registry

scripts/verify-neon-workflow-asset-tenant-isolation-postgres.sql runs through the API login role and verifies:

- Direct table SELECT/INSERT/UPDATE/DELETE privileges are absent.
- API can register and retrieve its own asset through scoped RPCs.
- Cross-owner/project lookup returns no asset.
- Replaying an asset ID under another owner/project fails closed.
- API cannot execute the worker-only quarantine RPC.
- Worker-only read/quarantine RPC grants are present.

Fixtures are rolled back.

## Backup and restore

scripts/verify-neon-postgres-backup-restore.sh performs a real custom-format pg_dump and pg_restore against the disposable CI PostgreSQL service.

- The restore database name is unique per process.
- Cleanup drops only the database created by this script; no fixed database name is dropped.
- The source database remains untouched.
- Schema/security signatures include relations, functions, triggers, RLS policies, enabled RLS and forced RLS counts.
- Row counts are compared for every table in executive_visuals.

The script does not alter Neon project settings, create branches, or invoke a production restore. A successful CI restore validates repository database backup/restore mechanics; it does not establish a production RPO/RTO or prove object-storage recovery.

## Remaining acceptance

Still required before paid production launch:

- Real staging HTTP/API two-tenant authorization and project membership tests.
- Actual Neon staging branch backup/restore exercise with approved owner credentials.
- Real branch-aware Object Storage recovery acceptance: child-branch inheritance/isolation, Instant restore semantics (database rewinds but Object Storage stays unchanged), and Reset from parent semantics (both database and Object Storage reset). See Batch 217 runbook.
- Measured recovery time and data-loss window, with an approved RPO/RTO.
- Production backup/alert delivery verification.

No production migration, restore, deployment or paid infrastructure provisioning is authorized by this batch.
