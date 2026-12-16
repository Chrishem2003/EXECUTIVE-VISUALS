# Batch 332 — Neon staging migration reconciliation

Date: 2026-12-16

## Why this batch exists

A read-only audit of the isolated Neon staging branch found that the application database has an existing migration ledger through version 23, but its recorded filenames for versions 21–23 belong to an older migration sequence. The current source tree has a different set of migrations numbered 0021–0023, followed by the canonical dubbing, provider-operation, transformation and financial migrations through 0036.

The staging database also lacks several objects required by the current staging integration branch, including the dubbing task/webhook tables, provider-operation journal, asset-upload reservations and durable video-transformation tables. The hosted staging service is still on an earlier deployment, and automatic deployment is disabled.

This is schema drift, not permission to overwrite or reset the database. Existing migration history and data must be preserved.

## Safe migration strategy

The script scripts/apply-neon-staging-workflow-migrations.mjs provides a guarded migration path:

1. Requires all source migrations 0001–0020 to be recorded with matching SHA-256 checksums.
2. Preserves the existing migration ledger rows, including legacy versions 21–23.
3. Applies the current source migrations 0021–0036 under new monotonic ledger versions beginning after the current maximum (24–39 for the audited ledger state).
4. Executes each migration and its ledger insert in one transaction.
5. Verifies the live Neon branch, project, endpoint, database and migration role using Neon session identity settings.
6. Requires the dedicated non-superuser executive_visuals_owner role and a direct, TLS-protected endpoint.
7. Verifies all workflow tables have RLS enabled, the API and worker logins have no direct table privileges, and only the worker can execute the dubbing registration RPC.
8. Does not deploy application code or change production.

The runner is plan-only by default. It never applies migrations on import or on ordinary application startup.

## Required environment

Set these only in a controlled local migration session, not on the public web runtime:

- NEON_STAGING_MIGRATION_TARGET=staging
- NEON_STAGING_MIGRATION_DATABASE_URL — direct endpoint URL for the approved staging database using executive_visuals_owner
- NEON_STAGING_MIGRATION_EXPECTED_HOSTNAME
- NEON_STAGING_MIGRATION_EXPECTED_BRANCH_ID
- NEON_STAGING_MIGRATION_EXPECTED_PROJECT_ID
- NEON_STAGING_MIGRATION_EXPECTED_ENDPOINT_ID
- NEON_STAGING_MIGRATION_EXPECTED_DATABASE
- NEON_STAGING_MIGRATION_EXPECTED_ROLE=executive_visuals_owner

Plan first:

    npm run plan:neon-staging-workflow-migrations

Applying is a separate, explicit operation and requires:

    NEON_STAGING_MIGRATION_CONFIRM=APPLY_TO_ISOLATED_STAGING npm run apply:neon-staging-workflow-migrations

Do not set the migration URL or confirmation on the production service. Do not use cloud_admin, a superuser, the API login or the worker login for this migration.

## Acceptance gates

After migration, verify:

- workflow_asset_upload_reservations
- workflow_dubbing_tasks and workflow_dubbing_webhook_inbox
- workflow_video_translation_tasks
- workflow_provider_operations
- video_transformation_plans and video_transformation_tasks
- workflow_dubbing_tasks.billable_audio_seconds
- register_workflow_dubbing_task_v2
- RLS on all workflow tables in migration 0031
- No direct table privileges for API or worker logins
- Worker-only execution for dubbing registration
- The existing hosted acceptance checks report zero API-accessible tables without RLS

## Current boundary

This PR adds a migration planner/runner and regression tests only. It does not execute the apply command, change the live staging database, deploy the staging service, or touch production. Actual staging migration application remains a separate explicit approval step after exact-head CI passes.
