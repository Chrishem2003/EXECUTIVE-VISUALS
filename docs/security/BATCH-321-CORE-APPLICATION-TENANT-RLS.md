# Batch 321 — Core application tenant RLS foundation

## Purpose

Add the first tenant-aware row-security layer to the isolated `executive_visuals_core` schema introduced by PR #1218. This is a separate additive migration (`0002-core-application-rls.sql`); it does not modify the existing Neon `executive_visuals` workflow/financial schema.

## Implemented

- Enables PostgreSQL row-level security on all 27 application tables in `executive_visuals_core`; the migration ledger remains admin-only.
- Adds transaction-context helpers based on `app.current_user_id`.
- Adds safe project access helpers for owner/editor/reviewer/viewer roles.
- Adds per-table read/write policies for identity/session, projects, project members, workspace documents, assets, workflows, jobs, workflow runs/node runs, job events, approvals, usage, evidence, campaign packs, creative artifacts, graph snapshots, audit events, timelines, reviews, consents, pipeline checkpoints and remediation records.
- Adds tenant-scope immutability triggers so an editor cannot transfer a row to another owner or project through an update.
- Leaves append-only delivery, creative, evidence, graph, audit and history records without update/delete policies; existing immutable triggers remain in place.
- Adds a disposable PostgreSQL 17 integration check for owner/editor/reviewer/viewer and cross-tenant access, verifies the app role has neither BYPASSRLS nor table ownership, and replays the migration to verify idempotency.

## Transaction contract required by the future async repository

After the application verifies the Supabase session and resolves its subject ID, each database unit of work must:

1. Acquire one client from the pool.
2. Begin a transaction.
3. Set the subject with `SELECT set_config('app.current_user_id', $1, true)` (the third argument makes it transaction-local).
4. Perform all reads/writes using that same transaction client.
5. Commit or roll back and release the client.

Never use session-level context on pooled connections. A missing actor context returns no row access by default. The application must not accept an actor ID directly from an untrusted request body.

## Role/ownership boundary

- The migration does not create production login roles or grant broad table privileges.
- The CI-only `ev_core_app` role is a disposable non-owner role with no superuser/BYPASSRLS attribute; its grants are only test fixtures.
- Production/staging runtime roles must be provisioned separately with least privilege and must not own core tables or have BYPASSRLS.
- RLS is enabled but not FORCE in this first slice because the fixed-search-path SECURITY DEFINER project-membership helpers require the schema owner to bypass table policies. The migration/admin owner is the explicit break-glass path. Do not connect the web application as the schema owner.
- The transaction-local GUC is a trusted-server context, not protection against a fully compromised application database credential. SQL injection prevention and strict parameterized queries remain mandatory.

## Verification

The Batch 320 `core-postgres-schema` CI job now also:
- applies migration 0002 after migration 0001;
- verifies all 27 application tables have RLS enabled;
- tests owner, editor, reviewer and viewer project/workspace behavior;
- tests cross-tenant reads/writes are denied;
- tests editor ownership transfer is denied;
- replays migration 0002 and repeats the checks.

## Remaining gates

This is not a runtime cutover or complete security acceptance. Remaining work includes:
- async repository implementation that sets actor context in every transaction;
- a least-privilege web role and separate worker role with explicit queue/job permissions;
- policy-level negative tests for every asset, job, evidence, campaign, timeline, review, consent, billing and remediation operation;
- Supabase identity mapping and session lifecycle integration;
- private object-storage tenant isolation and signed URL checks;
- isolated staging migration rehearsal, backup/restore and authenticated browser acceptance.

No hosted Neon/Render database was touched, no user data was copied, and no production deployment/provider spend was enabled.
