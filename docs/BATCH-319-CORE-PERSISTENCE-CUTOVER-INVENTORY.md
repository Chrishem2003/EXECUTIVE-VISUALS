# Batch 319 — Core persistence cutover inventory

**Inventory baseline:** `main` at `4e9eb5ea9335a16580dfa4e0b44f211d0d5b16c5` (5 Dec 2026)  
**Scope:** read-only source inspection. No hosted database, storage object, secret, deployment or customer data was changed.

## Executive finding

The application is not yet PostgreSQL-backed end to end. The API entry point imports `openDatabase` from `server/db.mjs`, opens `DB_FILE` with Node's `node:sqlite` `DatabaseSync`, and passes that synchronous SQLite handle through the application. The health endpoint explicitly reports `database: "sqlite"` and `storage: "local-disk"`.

The current Neon/PostgreSQL work is a set of specialized subsystems and integration paths, not a replacement for the core application database. A cutover must therefore migrate repositories and runtime composition, not merely add connection credentials or change the health label.

## Verified core runtime facts

| Area | Current source evidence | Current behavior |
|---|---|---|
| Database driver | `server/db.mjs` imports `DatabaseSync` from `node:sqlite` | Synchronous SQLite |
| Database creation | `server/index.mjs` calls `openDatabase(DB_FILE)` | One core SQLite handle |
| Database path | `DB_FILE` defaults to `DATA_DIR/executive-visuals.sqlite` | Local filesystem |
| Media root | `MEDIA_ROOT` defaults to `DATA_DIR/media` | Local filesystem |
| Data directory | `DATA_DIR` defaults to `./data` | Local filesystem; durability is separately classified |
| Readiness | `/api/health` returns `database: "sqlite"`, `storage: "local-disk"` | Correctly does not claim Postgres/private storage |
| Existing PG pool | `server/neon-postgres-pool.mjs` | Neon pooled/direct URL validation and `pg` pool construction |
| Existing cloud queue | `server/cloud-queue.mjs` | Dedicated PostgREST RPC queue adapter |
| Existing cloud storage | `server/cloud-storage.mjs` | Supabase Storage object operations |
| Existing cloud project/timeline adapters | `server/cloud-projects.mjs`, `server/cloud-timelines.mjs` | Separate project/timeline persistence paths |
| Local pipeline checkpoints | `server/sqlite-video-pipeline-checkpoints.mjs` | Explicit SQLite dependency |

## Core SQLite schema inventory

The current `openDatabase` bootstrap creates 27 tables:

1. `users`
2. `sessions`
3. `projects`
4. `project_workspace_documents`
5. `project_members`
6. `assets`
7. `workflows`
8. `jobs`
9. `workflow_runs`
10. `workflow_node_runs`
11. `job_events`
12. `video_generation_approvals`
13. `model_usage_events`
14. `evidence_records`
15. `evidence_record_events`
16. `campaign_delivery_packs`
17. `creative_project_artifacts`
18. `creative_graph_snapshots`
19. `audit_events`
20. `timelines`
21. `reviews`
22. `consents`
23. `video_pipeline_checkpoints`
24. `transformation_plans`
25. `control_remediation_actions`
26. `control_remediation_evidence`
27. `control_remediation_history`

The bootstrap also applies additive compatibility changes to `reviews` and `jobs` using `PRAGMA table_info` and `ALTER TABLE`. These must become versioned, ordered PostgreSQL migrations; a table-only copy is insufficient.

## Existing Neon migration inventory on main

The mainline tree contains nine files under `database/neon/migrations` (0001–0009). They cover specialized worker queue, video submission/financial controls, queue admission/recovery, credit settlement, atomic enqueue, approval bridge, retry recovery and safe cancellation paths.

These migrations do **not** establish parity for all 27 core SQLite tables. The integration SQL under `scripts/*postgres-integration.sql` is valuable test evidence but is not, by itself, a production schema migration or runtime cutover.

## Runtime call-graph and compatibility risks

- `server/index.mjs` and imported service modules use the SQLite handle through synchronous `.prepare(...).get/all/run`, `.exec`, and SQLite-specific SQL idioms.
- Existing authorization helpers (`getOwnedProject`, `getProjectAccess`, `canWriteProject`, `getOwnedAsset`, `getAccessibleAsset`) are SQLite-bound and are central to project and asset tenant boundaries.
- `server/sqlite-video-pipeline-checkpoints.mjs` is explicitly SQLite-specific.
- Startup creates local `uploads` and `derived` directories under `MEDIA_ROOT`; local upload policy and health reporting depend on persistence classification.
- Existing cloud projects, timelines, queue and storage adapters must not be assumed to cover every route or repository that still calls the core SQLite handle.

A complete inventory of every SQL call site, table owner, transaction boundary, background-worker dependency and data-retention rule remains a required engineering deliverable before schema translation is considered complete.

## Required migration strategy

### Phase 0 — Freeze and map (this inventory)
- Keep this baseline read-only.
- Enumerate all SQLite call sites by module and route.
- Map every table to its owning repository/service, write operations, transaction boundaries, indexes, constraints, triggers and authorization rule.
- Compare that matrix with all existing PostgreSQL migrations and adapters; classify each item as parity-complete, partial, or missing.

### Phase 1 — PostgreSQL schema and repository layer
- Build versioned migrations for missing core entities and exact behavioral constraints.
- Preserve append-only/immutable history and idempotency semantics.
- Establish explicit owner/project foreign-key relationships and tenant-scoped uniqueness.
- Define API and worker database roles separately; apply RLS/FORCE RLS where the runtime model supports it.
- Add disposable PostgreSQL 17/18 integration tests and negative cross-tenant tests.

### Phase 2 — Dual-read / controlled vertical slices
- Introduce repository interfaces with explicit async behavior; do not pretend synchronous SQLite calls are drop-in compatible with network PostgreSQL.
- Move one complete vertical slice at a time (read, write, authorization, events, recovery and tests).
- Avoid uncoordinated dual writes. If a temporary dual-write is unavoidable, define idempotency, reconciliation, backfill and rollback before enabling it.
- Keep SQLite authoritative until a slice passes parity and staging acceptance.

### Phase 3 — Staging cutover and data validation
- Use only the isolated Executive Visuals staging database.
- Verify schema version, row counts, foreign keys, tenant ownership, immutable hashes and representative application journeys.
- Run backup/restore, restart/redeploy persistence and authenticated browser acceptance.
- Record exact deployed commit and migration versions.
- Do not copy production data or modify production during this phase.

### Phase 4 — Production readiness (separate approval)
- Require a tested backup and recovery plan, monitoring/alerts, rollback decision, migration window and owner approval.
- Only then plan a production cutover. No production migration is authorized by this inventory.

## Definition of done

- All core tables and runtime write/read paths have PostgreSQL parity.
- No production route or worker silently falls back to local SQLite.
- All project and tenant access rules have positive and negative integration coverage.
- Durable workflow definitions, runs, revisions, job leases, approvals and audit history survive process restart/redeploy.
- Private media storage round-trip, checksum verification, authorization and cleanup pass on staging.
- Backup restoration and authenticated browser acceptance are documented and reproducible.
- Health/readiness reports the actual active backend and blocks paid workflows when durability prerequisites are missing.
- Production remains unchanged until separate explicit approval.

## Explicit non-goals for this phase

No production data copy, hosted migration, database reset, shared Supabase migration-history repair, storage deletion, secret rotation, Render service creation, paid infrastructure, provider generation spend or production deployment.
