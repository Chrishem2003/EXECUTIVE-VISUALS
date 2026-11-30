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

## Machine-readable 27-table disposition contract

`docs/migrations/sqlite-postgres-table-dispositions.v1.json` is the reviewed starting contract for all 27 source tables. It gives every table an explicit disposition and pins it to one of the two existing durable data boundaries: Supabase PostgreSQL for project/workspace/creative metadata and Neon PostgreSQL for the specialized queue/video-financial domain. It distinguishes identity mapping, security-material exclusion, existing-repository parity, semantic mapping, financial reconciliation, and new-repository requirements. These are planning dispositions, not claims that target schemas or data parity are already complete.

Important rules encoded in the contract:

- Supabase Auth remains the identity authority. Local `users.password_hash`, `users.password_salt`, and `sessions.token_hash` must never be copied.
- Local sessions are not migrated; users must re-authenticate through Supabase.
- Similar Neon queue/video table names do not authorize a blind copy. Jobs, events, approvals, usage and pipeline checkpoints require explicit semantic/financial reconciliation.
- Assets require both metadata parity and proof that each referenced private object exists with matching owner, project, byte size and SHA-256.
- No unknown table is silently discarded; it blocks planning until a disposition is reviewed. The validator also rejects any contract that permits migration execution, weakens production isolation, omits the backup gate, or adds a third application data boundary.

Run the review-only validator after generating the source inventory:

```sh
node scripts/build-sqlite-postgres-migration-plan.mjs sqlite-source-inventory.json > sqlite-postgres-migration-plan.json
```

The validator checks exact 27-table coverage, duplicate/unknown/missing tables, source integrity, row-count metadata and the no-row-values/no-source-mutation assertions. It emits a per-table count and disposition plus a deterministic schema/metadata fingerprint. It performs **no data migration and no database writes**. Because the source may use SQLite WAL mode, the main-file SHA-256 is not a complete WAL-aware backup fingerprint; a verified consistent backup is still mandatory.

Run the dedicated test suite with `npm run verify:sqlite-postgres-plan`.

## Live Supabase staging target reconciliation (read-only)

A read-only inspection of the connected `Executive Visuals Staging` Supabase project (`ceqghiznfcwntvhmtfkm`) found **17 candidate target tables** matching 16 source table names plus the usage-ledger candidate `ai_usage_cost_events`. All 17 reported zero target rows at inspection time; these are target-side counts only and say nothing about the legacy SQLite source. The observed columns and RLS status are recorded in `docs/migrations/supabase-staging-target-observation-20261130.json`.

The live schema already contains targets for projects, workspace documents, project members, assets, workflows, jobs, workflow runs, workflow node runs, job events, video approvals, timelines, reviews, consents, audit events, video checkpoints and creative project artifacts. Existing repository modules were verified for projects, assets, queue, approvals, timelines, reviews, checkpoints and creative artifacts. Several target tables exist but still need durable repository integration—especially workspace documents and workflow/run/node state. A first Supabase repository module for workspace documents and workflow definitions is now implemented with revision compare-and-swap, project authorization and JSONB mapping; it is not yet wired into the HTTP routes, so the SQLite route path remains active.

Eight application tables were **not found** in the staging `executive_visuals` schema and need explicit schema plus repository work: `evidence_records`, `evidence_record_events`, `creative_graph_snapshots`, `transformation_plans`, `control_remediation_actions`, `control_remediation_evidence`, `control_remediation_history`, and `user_access_controls`.

The source `model_usage_events` has no exact target table. `ai_usage_cost_events` is only a candidate: currency/units, token counts, provider costs, status and idempotency must be reconciled before any import. This prevents us from incorrectly treating cost telemetry as a credit-ledger entry.

The 27-table migration therefore targets the existing Supabase staging application schema. Neon remains the separate specialized provider/worker financial subsystem; do not duplicate legacy Supabase application queue rows into Neon. No Supabase migration or data write was applied during this inspection.

## Atomic workflow execution persistence foundation

The first workflow execution persistence batch now includes:

- `server/cloud-workflow-runs.mjs`: a Supabase service-role repository for atomic run creation, with owner/project authorization, stable UUID checks, snapshot hash checks and initial node-state validation.
- `supabase/migrations/20261130180000_atomic_workflow_run_enqueue.sql`: a server-only RPC that locks on run ID, validates the current workflow revision and project editor access, then inserts the job, workflow run, node-run rows and initial job event in one transaction. Repeated requests with the same run ID replay the original receipt; mismatched replays fail.
- A separate readiness RPC proves that the atomic enqueue function is installed before the repository reports ready.
- Focused tests verify RPC arguments, access denial, invalid node states, idempotency safeguards, migration privileges and the transaction contract.

This foundation is **not yet connected to the HTTP run route or the worker**. The current workflow executor still reads and updates SQLite. Do not enable this repository until the cloud worker can claim the queued job and update workflow/run/node state in the same durable PostgreSQL boundary. That avoids creating queued jobs that no worker can execute.

## Evidence ledger persistence foundation

A further repository batch now covers evidence submission and review:

- `server/cloud-evidence-ledger.mjs` provides scoped list/get, atomic create/review calls and event history reads.
- `create_evidence_record_v1` validates the source asset's current SHA-256 and project scope, then inserts the immutable evidence record and `submitted` event in one transaction.
- `review_evidence_record_v1` locks the evidence row, enforces owner/editor/reviewer scope, rejects final-decision rewrites, updates only review fields and appends the review event atomically.
- Both RPCs are service-role-only, use a fixed search path and have a readiness probe.
- The repository tests authorization before calling persistence; the existing API still performs its source-file integrity verification before submission/review.

Like the workspace/workflow repositories, the evidence adapter is implemented but not yet wired into the HTTP routes. The SQL migration is not applied, so the current SQLite evidence path remains authoritative.

## Protected staging backup export

> **Critical current-state warning (2026-11-30):** the canonical Render staging service is on the Free plan and reports ephemeral local storage; Free web services do not support Shell/SSH. A redeploy, restart, or free-instance spin-down can discard the local SQLite file. **Do not merge-and-deploy this branch to the canonical staging service in an attempt to unlock the export route.** That would risk replacing the source before the new route exists. The route now additionally refuses to export unless the runtime positively reports an operator-confirmed persistent volume and `REQUIRE_PERSISTENT_DATA_DIR=true`; this is a safety guard, not a way to recover an already-ephemeral source. No verified source backup has been found. Do not provision paid compute or a disk without explicit cost approval.

The canonical staging API has an optional owner-only download route:
`GET /api/admin/operations/sqlite-source-backup`.

It remains hidden (404) unless the request is served by the canonical staging Render service, `STAGING_SQLITE_BACKUP_EXPORT_ENABLED=true`, the verified platform owner has a fresh Supabase AAL2 session (10-minute maximum), durable Supabase security-event auditing is configured, a local `x-sqlite-backup-fingerprint-key` of at least 32 bytes is supplied, and the per-owner 30-minute rate limit is clear. **It additionally returns HTTP 409 and refuses to export unless `DATA_DIR_PERSISTENCE` resolves to `operator-confirmed-volume` and `REQUIRE_PERSISTENT_DATA_DIR=true`.** This prevents a fresh/empty database on an ephemeral service from being mistaken for the original source.

The endpoint creates a SQLite Online Backup API snapshot, verifies SQLite integrity and foreign keys, writes a manifest with per-table HMAC fingerprints, and streams the database plus manifest as a gzip TAR download. It does not return row values in an API response, store the fingerprint key, or write a backup into the repository. The temporary files are removed after streaming. The export is audited before the download begins.

### Operator procedure (staging only)

1. Sign in to the canonical staging app with the platform-owner account and complete MFA so the session reports AAL2.
2. Generate a unique local fingerprint key. Keep it out of chat, source control, Render logs, and the downloaded archive:

```powershell
$key = [Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(48))
```

3. **Only if a durable source volume was already in place before deployment** and the service reports `operator-confirmed-volume`, deploy the reviewed code to canonical staging and enable only `STAGING_SQLITE_BACKUP_EXPORT_ENABLED=true`. Do not do this on the current Free/ephemeral service.
4. While signed in to the staging app, open the browser developer console on the staging origin and run the following:

```js
const key = window.prompt("Paste your locally generated SQLite fingerprint key. It will be sent only to this staging origin.");
if (!key || new TextEncoder().encode(key).length < 32) throw new Error("A 32-byte-or-longer local fingerprint key is required.");
const response = await fetch("/api/admin/operations/sqlite-source-backup", {
  method: "GET",
  credentials: "same-origin",
  cache: "no-store",
  headers: { "x-sqlite-backup-fingerprint-key": key }
});
if (!response.ok) throw new Error("Staging backup export failed: " + response.status + " " + (await response.text()));
const blob = await response.blob();
const disposition = response.headers.get("content-disposition") || "";
const filename = disposition.match(/filename="([^"]+)"/)?.[1] || "executive-visuals-staging-sqlite-backup.tar.gz";
const link = document.createElement("a");
link.href = URL.createObjectURL(blob);
link.download = filename;
link.click();
setTimeout(() => URL.revokeObjectURL(link.href), 60000);
console.info("Downloaded verified SQLite backup", {
  sha256: response.headers.get("x-sqlite-backup-sha256"),
  tables: response.headers.get("x-sqlite-backup-table-count"),
  rows: response.headers.get("x-sqlite-backup-row-count"),
  integrity: response.headers.get("x-sqlite-backup-integrity")
});
```

5. Extract the TAR.GZ locally. Set the same key in your local PowerShell session and run `node scripts/sqlite-consistent-backup.mjs verify <extracted-database-file>`. This verifies the manifest and performs a disposable scratch restore/parity check.
6. Keep the key separately for later per-table source/target parity checks. Do not upload the backup or key into chat. The next migration phase should use the verified local backup and a separate reviewed data-transfer procedure.

If the staging service is still on Render Free, do not attempt SSH or dashboard Shell; those are not supported for Free web services. Keep the feature flag off until the source is safely preserved and durable storage is confirmed.
### Current Free-plan recovery blocker

The current canonical service cannot safely use the route above: Render's Free web-service tier has no dashboard Shell/SSH, and the service has no confirmed persistent disk. A code deploy would replace the runtime before the new route could read the prior container's ephemeral file. There is no supported connector action that can read that private container filesystem. Until an independently preserved SQLite file is available, or the owner explicitly authorizes a priced temporary access path, the source backup and data backfill remain blocked. Keep the current staging service undeployed; do not change its branch, restart it, or change its environment in an attempt to retrieve the database.


## WAL-consistent source backup and restore proof

The repository now includes `scripts/sqlite-consistent-backup.mjs`, which uses Node's SQLite Online Backup API rather than copying the live `.db` file or trying to pair it manually with `-wal` and `-shm` files.

It opens the source read-only, writes a new backup without overwriting an existing file, runs `PRAGMA quick_check` and `PRAGMA foreign_key_check`, records schema/index/foreign-key metadata and row counts, and computes per-table HMAC-SHA-256 fingerprints. The fingerprint key is never written to the manifest; its short key ID is recorded so a later verification can reject the wrong key. Backup and manifest are published atomically with no-overwrite hard links. The `verify` command reopens the backup, validates its file hash and keyed table fingerprints, then performs a second Online Backup API copy into a temporary scratch database and compares schema, row counts and HMAC fingerprints before removing the scratch copy.

Use it only against a source file obtained through an approved staging-only access path. Do not copy the live database file directly from a running WAL-mode service.

```powershell
# Generate a dedicated high-entropy fingerprint key locally and keep it outside Git.
$env:SQLITE_BACKUP_FINGERPRINT_KEY = node -e "process.stdout.write(require('node:crypto').randomBytes(48).toString('base64url'))"

# Create a new snapshot. The destination and its .manifest.json must not already exist.
node scripts/sqlite-consistent-backup.mjs create D:\\path\\to\\app.db D:\\backups\\executive-visuals-staging.sqlite

# Verify the exact backup and manifest, including a scratch restore/parity test.
node scripts/sqlite-consistent-backup.mjs verify D:\\backups\\executive-visuals-staging.sqlite
```

Keep the key securely for the later independent restore/parity exercise. Do not add it to repository files, application configuration, logs, or a public issue. A successful backup command is not itself the restore exercise: restore the copy into an isolated scratch database, rerun integrity and foreign-key checks, compare table counts/fingerprints, and exercise representative application reads before authorizing any backfill.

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

The read-only inspector is now wired to a protected diagnostic route:

```
GET /api/admin/operations/sqlite-source-inspection
```

The route fails closed unless all conditions hold:

- `RENDER_SERVICE_ID` exactly matches the canonical staging service ID
  `srv-dbtajsek1f9s73bbe97g`;
- `STAGING_SQLITE_INSPECTION_ENABLED=true` is explicitly set on that staging
  service;
- the authenticated account is the verified platform owner with a current
  Supabase AAL2 session and authentication no older than ten minutes;
- the per-owner inspection rate limit allows the request.

The route reads the configured `DB_FILE` using SQLite read-only/query-only
mode and returns schema metadata, per-table row counts, integrity results and
a main-database-file fingerprint. It never returns row values, row identifiers, passwords, session tokens,
asset content or the absolute filesystem path. Responses are marked
`Cache-Control: no-store`; repeated inspections are rate limited. Access
attempts are recorded through the Supabase security-event audit path.

The route is deliberately disabled by default and returns 404 on every other
Render service. It has **not** been enabled in Render or deployed. Enable the
feature flag only on the canonical staging service after reviewing this PR;
do not set it on production.

Exact live row counts and the source file fingerprint remain **unverified**
until this PR is deployed to canonical staging and an owner performs the
inspection. They must not be guessed from the schema initializer or Neon
table counts.
