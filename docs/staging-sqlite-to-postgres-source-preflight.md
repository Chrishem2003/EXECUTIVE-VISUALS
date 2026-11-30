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

## Confirmed SQLite application schema inventory

At the current staging integration commit, `server/db.mjs` initializes exactly
**27 application tables**. This confirms the 27-table scope from the migration
plan. The list below is taken from the actual schema initializer, not inferred
from the separate Neon queue schema:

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
16. `creative_project_artifacts`
17. `creative_graph_snapshots`
18. `audit_events`
19. `timelines`
20. `reviews`
21. `consents`
22. `video_pipeline_checkpoints`
23. `transformation_plans`
24. `control_remediation_actions`
25. `control_remediation_evidence`
26. `control_remediation_history`
27. `user_access_controls`

This is a **schema inventory only**. It does not establish that all 27 tables
currently contain rows or that every table must be copied verbatim. The source
inventory command will report exact row counts and foreign-key relationships.
Every table must receive an explicit disposition: migrate, map to an existing
durable repository, archive after verified reconciliation, or retain only as
an explicitly approved compatibility table.

Known existing repository boundaries:

- Supabase Auth remains the identity authority. Do not migrate password hashes,
  local browser sessions, or bearer/refresh tokens into Neon.
- Cloud project and creative artifact PostgreSQL repositories already exist,
  but the application can still fall back to SQLite. Their presence is not
  proof that the SQLite mirror has been reconciled or retired.
- Neon queue, video financial, approval, and Batch 178 tables are specialized
  persistence domains. Similar table names do not prove equivalent semantics
  or allow blindly copying the legacy `jobs`, `job_events`, or approval rows.
- The remaining workflow, timeline, review, evidence, consent, checkpoint,
  transformation and control-remediation records need explicit repository
  mapping and tenant-isolation tests before cutover.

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
2. Reconcile all 27 source tables against application repositories and the
   target PostgreSQL schema; identify every source table, including empty and
   legacy/unused tables.
3. Define explicit conversions for SQLite-specific defaults, integer
   autoincrement keys, case-insensitive email uniqueness, JSON text, triggers,
   timestamps, and foreign keys.
4. Preserve Supabase Auth as the identity authority. Map rows only through
   verified Supabase auth subjects and explicit ownership reconciliation.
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


## Live canonical staging checks (2026-11-30)

The canonical staging Render service was checked without changing its
configuration or deploying code:

- `GET /api/health` returned HTTP 200.
- The top-level application database still reports `sqlite`.
- `persistence.dataDirectory` reports `unverified`; the application does
  not assert a verified persistent volume.
- The Neon subsystem reports ready for its queue, financial ledger, video
  enqueue, Batch 178 persistence and private storage checks.
- Cloud projects and creative artifacts report Supabase PostgreSQL and
  durable-across-deploys readiness.
- `GET /api/ready` returned HTTP 503 because the persistent-volume check is
  blocked. The Neon subsystem being ready does not override this blocker.

The staging Render service is currently on the Free plan. Render documents
that Free web services do not support persistent disks or dashboard/SSH shell
access. Consequently, the live SQLite file cannot be safely copied or opened
through the available Render access on this plan. No disk, paid plan, new
service, or production change was made.

The read-only inspector is ready for a verified staging-only SQLite backup.
Exact live row counts and the source file fingerprint remain **unverified**;
they must not be guessed from the schema initializer or Neon table counts.
To obtain those facts without paid infrastructure, the next implementation
must provide a narrowly scoped, authenticated, owner-plus-recent-MFA staging
inspection path, or the operator must export a verified staging backup using
an access method supported by the service plan. Any diagnostic endpoint must
return schema metadata and counts only, never row values or secrets.


## Next batch: owner-gated staging inventory API

A narrowly scoped API endpoint has been added at
`GET /api/admin/migrations/sqlite-inventory`. It returns SQLite engine and
schema metadata, exact per-table row counts, columns, indexes, foreign keys,
views, triggers, quick-check status and foreign-key violation count. It never
returns row values, password hashes, session tokens, SQL trigger bodies or the
absolute database path.

The endpoint is fail-closed and is available only when all of these hold:

- Render's documented `RENDER_SERVICE_ID` equals the canonical staging service
  ID `srv-dbtajsek1f9s73bbe97g`;
- `STAGING_SQLITE_INVENTORY_ENABLED=true` is explicitly set on that staging
  service;
- Supabase authentication is active and the caller is the verified platform
  owner with a recent AAL2/MFA session (maximum age 10 minutes);
- server-side Supabase security-audit storage is configured and the access
  event is successfully recorded;
- the caller has not exceeded one request per ten minutes.

If any condition fails, the endpoint returns an error without exposing the
inventory. It is not enabled by default. Do not set the feature flag on
production. Do not add the flag to a shared Render environment group.

### Enable only after staging deploy approval

After this branch has passed CI and is reviewed, the operator can deploy the
verified commit to the existing canonical staging service (auto-deploy remains
off). Then set `STAGING_SQLITE_INVENTORY_ENABLED=true` for that service only
and apply the environment change through the reviewed staging deploy. Render
sets `RENDER_SERVICE_ID` automatically; the endpoint also checks its exact
value against the canonical staging service ID. No new service, disk, plan
upgrade or secret is required.

The endpoint is intentionally not called as part of deploy or health checks.
After a successful authenticated request, store the returned JSON as a
restricted migration artifact and use it to build the explicit 27-table
migration/disposition matrix. Disable the feature flag after capturing the
inventory. The API does not export customer rows and is not a database backup.

### Current implementation boundary

The new route and inventory helper are implemented in the staging-only feature
branch with unit tests. It has not been deployed, the feature flag has not been
set, and no live inventory has yet been collected. The main app database is
still SQLite; this batch only provides a safe inspection path.
