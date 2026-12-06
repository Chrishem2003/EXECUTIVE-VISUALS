# Batch 375 — mainline PostgreSQL cutover inventory

**Status:** source inventory and implementation plan only.  
**Baseline:** `main` at `93884c9942febeac6f887b1dee8e181005796d45` (inspected 6 December 2026).  
**Release decision:** not approved for public customer workloads.  
**Scope:** repository-side analysis; no hosted database, Render service, secret, storage bucket, production or staging resource is changed.

This document is deliberately based on the current `main` tree. Feature branches and green CI on stacked PRs are not treated as part of mainline until merged and re-verified.

## 1. Verified runtime architecture

The current API composition is still SQLite-first:

- `server/index.mjs` imports `openDatabase` from `server/db.mjs`, resolves `DB_FILE` (default `data/executive-visuals.sqlite`) and opens the database during process startup.
- The same composition imports the local workflow executor from `server/workflow-executor.mjs` and local queue functions `claimNextJob`, `completeJob`, `recoverExpiredJobs` and `renewJobLease` from `server/queue.mjs`.
- `server/workflow-executor.mjs` uses synchronous SQLite statements for workflow run/node state, project workspace context, accessible assets and model-usage recording.
- `server/queue.mjs` claims, renews, recovers and completes rows in the local `jobs` table.
- PostgreSQL adapters exist, including `server/neon-postgres-queue.mjs`, `server/neon-postgres-video-enqueue.mjs` and Neon financial/worker modules. Their existence does not establish that the API's general workflow executor or all application repositories have been cut over.
- `server/cloud-queue.mjs` is a separate Supabase/PostgREST adapter; it is not a proof of Neon compatibility or of a single PostgreSQL source of truth.
- The dedicated SQLite video checkpoint module `server/sqlite-video-pipeline-checkpoints.mjs` is another explicit SQLite-backed domain requiring a replacement or a documented, approved retention boundary.

The key invariant for the migration is therefore: **one authoritative PostgreSQL persistence path for each active application domain, with no split-brain SQLite/PostgreSQL reads or dual writes.**

## 2. SQLite schema inventory

The following 26 tables are declared by `openDatabase()` in `server/db.mjs` on the inspected mainline:

| Domain | Tables |
| --- | --- |
| Identity and sessions | `users`, `sessions` |
| Projects and collaboration | `projects`, `project_workspace_documents`, `project_members` |
| Assets and workflows | `assets`, `workflows` |
| Jobs and workflow execution | `jobs`, `workflow_runs`, `workflow_node_runs`, `job_events` |
| Video approval and usage | `video_generation_approvals`, `model_usage_events` |
| Evidence and audit | `evidence_records`, `evidence_record_events`, `audit_events` |
| Campaign and creative artifacts | `campaign_delivery_packs`, `creative_project_artifacts`, `creative_graph_snapshots` |
| Editing and review | `timelines`, `reviews`, `consents` |
| Pipeline and governance | `video_pipeline_checkpoints`, `transformation_plans`, `control_remediation_actions`, `control_remediation_evidence`, `control_remediation_history` |

This is the table inventory declared in `db.mjs`, not a claim that every row has been reconciled or that these are the only persistence mechanisms in the application. Each domain must also be searched for file-backed JSON, local media paths, in-memory state and secondary SQLite stores before its cutover can be accepted.

## 3. PostgreSQL coverage visible on main

Main contains these nine ordered Neon migrations:

1. `0001_worker_queue.sql`
2. `0002_video_submission_ledger.sql`
3. `0003_video_financial_controls.sql`
4. `0004_queue_admission_and_recovery.sql`
5. `0005_pre_ingestion_credit_settlement.sql`
6. `0006_atomic_video_enqueue.sql`
7. `0007_video_approval_bridge.sql`
8. `0008_retryable_submission_recovery.sql`
9. `0009_safe_queued_video_cancellation.sql`

These migrations provide meaningful queue/video/financial primitives. They do **not** constitute a demonstrated PostgreSQL replacement for the 26-table SQLite application schema above. The separate Supabase migration directory and its migration ledger must not be replayed or repaired against a shared project as a shortcut. Neon and Supabase targets require an explicit, reviewed schema baseline and independently verified target identity.

## 4. Repository and execution cutover map

| Slice | Current mainline evidence | Required completion |
| --- | --- | --- |
| API database bootstrap | `server/index.mjs` opens `server/db.mjs` SQLite | PostgreSQL pool/repository composition, readiness checks, and no implicit SQLite fallback on the staging cutover path |
| Identity and project access | `db.mjs` owns users, sessions, projects, members and workspace documents | Actor-scoped async repository; membership/role checks; RLS and negative cross-tenant tests |
| Assets | SQLite `assets` table plus local path usage; separate cloud asset adapters exist | Durable metadata, private object storage, immutable ownership, checksum and publication lifecycle |
| Workflow definitions/runs | `workflows`, `workflow_runs`, `workflow_node_runs` in SQLite; executor uses local statements | Versioned definitions and snapshots, run/node compare-and-set transitions, approvals and history on PostgreSQL |
| Queue and worker | `queue.mjs` local `jobs`; Neon queue adapter exists separately | One durable job/run identity, fenced lease token, heartbeat, retries, cancellation, crash recovery and terminal finalization |
| Usage and financial controls | SQLite model usage and approval tables coexist with Neon video financial primitives | Atomic budget and credit reserve/settle/release/refund, provider actual-cost evidence and idempotency |
| Timeline and review | SQLite timeline/review state and separate cloud timeline modules | Project-scoped persistence, optimistic revisions, review/approval linkage and authenticated browser acceptance |
| Evidence and governance | SQLite evidence/audit/control-remediation tables | Append-only durable audit/evidence records with tenant scope and export verification |
| Campaign and creative artifacts | SQLite campaign/creative artifact stores plus a PostgreSQL artifact adapter | One canonical persistence authority, revisions, conflict handling and recovery |
| Video checkpoints | `sqlite-video-pipeline-checkpoints.mjs` | PostgreSQL-backed checkpoints or a narrowly documented, tested local-only boundary that is not used for durable cloud execution |

## 5. Ordered implementation sequence

### Batch 376 — schema and repository contracts

- Define async repository contracts for identity, projects, workspace documents, assets, workflow definitions/runs/nodes, jobs, approvals, usage, timeline/review, evidence and creative artifacts.
- Map every SQLite table, column, constraint, index, foreign key, status enum and idempotency key to a PostgreSQL migration.
- Define tenant ownership and project-membership policies before enabling runtime traffic.
- Keep the existing SQLite runtime unchanged while the new PostgreSQL path is developed and tested in isolation.

### Batch 377 — one PostgreSQL workflow execution path

- Compose the API workflow endpoints and executor against the same PostgreSQL repositories.
- Move workflow create/list/status/approval/requeue/cancel/recovery and node transitions together.
- Bind run, job, approval, provider submission, asset publication and financial ledger records to the same idempotency identity.
- Remove local queue/executor fallback from the activated PostgreSQL staging path; do not dual-write.

### Batch 378 — worker and media durability

- Use fenced leases, heartbeat, bounded retry, dead-worker recovery and idempotent terminal settlement.
- Persist asset metadata and publish private object storage only after checksum and ownership validation.
- Prove upload/download/delete, revocation, tenant isolation and restart/redeploy durability.
- Ensure cancellation stops or reconciles provider work without double settlement.

### Batch 379 — remaining application repositories

- Port timeline/review, creative artifacts, campaign packs, evidence/audit, consent, transformation plans, control remediation and video checkpoints.
- Retain existing API contracts where safe; remove duplicate stores only after parity and restore evidence.

### Batch 380 — cutover and acceptance

- Run migration replay and full integration suite against disposable PostgreSQL first.
- Test owner/editor/reviewer/viewer permissions and cross-tenant read/write denial.
- Test duplicate enqueue, concurrent claims, lease expiry, worker crash, cancellation, approval/requeue, provider failure, output publication and exact-once financial settlement.
- Verify authenticated browser flows from project creation through workflow execution, editing, review and private delivery.
- Apply schema changes to the single canonical staging target only after a separately documented explicit owner approval; record the exact target branch and deployed commit.
- Perform backup/restore and source-data reconciliation only if an independently verified, integrity-checked source backup exists. Do not restart or redeploy an ephemeral service in an attempt to recover its local SQLite file.

## 6. Acceptance checklist

A batch is not complete because a migration file or adapter exists. All of the following are required for the relevant slice:

- [ ] Schema and repository coverage documented against the SQLite inventory.
- [ ] All reads and writes in the active path use the same PostgreSQL source of truth.
- [ ] No dual-write or silent SQLite fallback.
- [ ] Tenant isolation, least-privilege roles and negative authorization tests pass.
- [ ] Idempotency, transaction boundaries, optimistic concurrency and lease fencing pass.
- [ ] Restart, crash recovery, retry, cancellation and restore behavior pass.
- [ ] Exact-head CI, typecheck, build and non-skipped PostgreSQL integration pass.
- [ ] Authenticated staging browser acceptance passes on the exact deployed commit.
- [ ] Release documentation reflects what is merged, CI-verified, staging-accepted and production-accepted separately.

## 7. Explicit non-actions and release boundary

This inventory does not authorize or perform:

- hosted migrations or SQL writes;
- staging or production restarts, redeploys or environment changes;
- production merges or deployments;
- new Render services, paid plans or paid infrastructure;
- provider spend, checkout activation or customer uploads;
- credential changes, secret disclosure or data copying;
- destructive cleanup or removal of the existing SQLite implementation.

The public release remains **NOT APPROVED** until the complete end-to-end gates pass. See [issue #953](https://github.com/Chrishem2003/EXECUTIVE-VISUALS/issues/953) for the controlling executor cutover requirements and [issue #663](https://github.com/Chrishem2003/EXECUTIVE-VISUALS/issues/663) for canonical staging and creative-pipeline acceptance.
