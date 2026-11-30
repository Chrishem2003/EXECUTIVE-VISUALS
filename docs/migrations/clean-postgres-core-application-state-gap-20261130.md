# Remaining application-state migration gap — 2026-11-30

The clean staging database now contains the 14-version Neon queue, financial, approval, and Batch 178 persistence foundation. It is not yet a complete replacement for the application's SQLite database.

## SQLite-owned application state still not represented in the new Neon database

The repository's `server/db.mjs` currently creates these application tables. Some have Neon counterparts with different schemas/contracts; counterpart presence does not mean the SQLite data path or API has been migrated.

- Projects and collaboration: `projects`, `project_members`, `project_workspace_documents`
- Asset catalogue and metadata: `assets`
- Workflow definitions and execution records: `workflows`, `workflow_runs`, `workflow_node_runs`
- Usage, audit and evidence: `model_usage_events`, `audit_events`, `evidence_records`, `evidence_record_events`
- Creative production: `creative_graph_snapshots`, `timelines`, `reviews`, `consents`, `video_pipeline_checkpoints`, `transformation_plans`
- Operations: `control_remediation_actions`, `control_remediation_evidence`, `control_remediation_history`, `user_access_controls`
- Artifact storage: `creative_project_artifacts` (a separate Postgres adapter exists in the repository, but its target and production routing must be verified before counting it as Neon-backed)

The SQLite `jobs`, `job_events`, and `video_generation_approvals` tables also remain part of the current API process. Neon has durable queue and approval tables, but the current Neon approval dispatch still reads and updates the local SQLite approval/project records. This is a bridge, not a completed replacement.

## Authentication boundary

The platform's existing Supabase authentication boundary remains in place. Local `users` and `sessions` should not be copied into Neon without an explicit identity architecture decision. Supabase remains responsible for authenticating users; Neon repositories should use the authenticated Supabase user UUID as `owner_id`.

## Why this is a launch blocker

The Render staging API still opens `DB_FILE` through `openDatabase()` and reads/writes SQLite-backed projects, memberships, workspace documents, assets, workflows, timelines and approval records. A clean Neon queue database alone does not remove the Free Render ephemeral-filesystem risk for those records.

## Required next batch

1. Define Neon-native project, membership, workspace-document, asset, workflow, timeline and evidence schemas with owner-scoped RLS.
2. Implement transaction-scoped repositories that set `app.owner_id` locally on each checked-out connection.
3. Add integration tests for owner/member authorization, optimistic revisions, asset ownership and storage-path binding.
4. Route the actual API endpoints through those repositories behind an explicit staging-only feature gate.
5. Move approval creation and status reads off the SQLite bridge.
6. Prove API and worker use the same durable asset/project identities before connecting Render staging.
7. Keep SQLite fallback disabled for the Neon staging path only after full route and worker acceptance; leave production unchanged.

Do not describe the clean PostgreSQL database as a complete application cutover until this state migration and API routing are complete.
