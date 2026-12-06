# Batch 319 — SQLite/PostgreSQL persistence parity inventory

**Status:** source inventory and parity-gate implementation; no hosted migration performed.

## Confirmed mainline facts (6 December 2026)

- The main API imports `openDatabase` from `server/db.mjs` and initializes a local SQLite database using `DB_FILE` under `DATA_DIR`.
- The same API configures `MEDIA_ROOT` beneath the local data directory and writes uploaded media to local paths.
- The API health response explicitly reports `database: "sqlite"` and `storage: "local-disk"`.
- The current SQLite schema in `server/db.mjs` defines application identity, sessions, projects, workspace documents, project membership, assets, workflows, jobs, workflow runs, node runs, audit/job events, campaign delivery packs, creative artifacts, timelines, reviews, consents, and other operational tables.
- PostgreSQL/Neon support already exists for selected subsystems (financial ledgers, queue/execution slices, private assets, provider files, billing and other bounded domains). Those integrations do not establish whole-application persistence parity.

## New read-only audit

Run:

```sh
npm run audit:persistence-parity
npm run verify:persistence-parity-audit
```

For machine-readable evidence:

```sh
node scripts/persistence-parity-audit.mjs --json
```

The scanner inventories:
- SQLite table definitions from the canonical local schema.
- Direct SQLite runtime references and modules importing the SQLite repository.
- Same-name table definitions in checked-in PostgreSQL migrations.
- Local database/media path configuration references.
- A per-table list of migration candidates requiring schema review.

A same-name table is deliberately labelled a **candidate**, not parity. The report does not connect to a database, read secrets, apply migrations or mutate data.

## First exact-head CI inventory result

The scanner ran against the repository source tree on the Batch 319 branch:

- 829 source/migration files scanned.
- 27 SQLite table definitions found in `server/db.mjs`.
- 16 same-name PostgreSQL migration definitions found; each still requires column/constraint/index/trigger/RLS/transaction review.
- 11 SQLite tables had no same-name PostgreSQL migration definition in the scanned migrations.
- 12 direct SQLite runtime references, 19 imports of `server/db.mjs`, and 27 local database/media persistence configuration references were found.

**Same-name migration candidates (16):** `assets`, `audit_events`, `campaign_delivery_packs`, `consents`, `job_events`, `jobs`, `project_members`, `project_workspace_documents`, `projects`, `reviews`, `timelines`, `video_generation_approvals`, `video_pipeline_checkpoints`, `workflow_node_runs`, `workflow_runs`, `workflows`.

**No same-name migration definition found (11):** `control_remediation_actions`, `control_remediation_evidence`, `control_remediation_history`, `creative_graph_snapshots`, `creative_project_artifacts`, `evidence_record_events`, `evidence_records`, `model_usage_events`, `sessions`, `transformation_plans`, `users`.

The 16 candidates are not marked complete. The 11 missing names are an immediate schema-design backlog, not permission to create parallel tables without reviewing existing related systems. In particular, identity/session tables must be reconciled with the selected identity provider, and financial/evidence/creative records must reuse existing canonical ledgers and artifact repositories.

## Migration sequence (no production or hosted writes)

1. **Inventory and freeze the source contract.** Record every SQLite table, index, trigger, repository method, write path, worker dependency and file-backed media path. Extend the static scanner findings with a manually reviewed write-path map.
2. **Canonical PostgreSQL schema.** Compare every column, type, default, unique/foreign-key/check constraint, index, trigger, owner immutability rule, audit event and transaction boundary. Reconcile migration order and schema ownership. Do not copy shared NEMA/platform Supabase migration history.
3. **Tenant authorization.** Add owner/project constraints, RLS and FORCE RLS where appropriate, least-privilege API/worker roles, and negative cross-tenant tests for reads, writes, object operations and job transitions.
4. **Repository vertical slices.** Port identity/session, project/workspace, asset metadata, workflow definitions/runs, jobs/events, timeline/revisions, reviews/consents and campaign/creative records using one canonical PostgreSQL pool and transaction model. Avoid a second queue, asset catalogue, or financial ledger.
5. **Private media.** Verify signed upload, byte-size/MIME/SHA-256 validation, private download, delete/cleanup, lease-fenced recovery and tenant isolation against the existing canonical staging bucket.
6. **Cutover rehearsal.** Use a disposable isolated staging database and synthetic fixtures only. Prove idempotent migration/import, row counts/checksums, rollback/restart, backup/restore, and no data loss. Do not copy the historical SQLite database without a separate explicit owner-approved plan.
7. **Application acceptance.** Verify authenticated browser journeys, project isolation, durable workflow execution and worker restart/recovery; record the exact deployed staging commit and evidence.
8. **Release.** Keep production auto-deploy disabled, no production migration/deploy, no paid provider execution and no customer uploads until separately approved release gates pass.

## Explicit non-goals and release boundary

- No live database connection, schema inspection or migration was attempted by this source audit.
- No hosted migration, SQLite data copy, bucket mutation, credential/secret change, paid service or provider generation was performed.
- The canonical staging service and existing shared NEMA/Supabase projects remain untouched.
- This batch does not claim PostgreSQL cutover, durable media, backup/restore acceptance or public-launch readiness.

## Next implementation slice

The next batch should take the inventory output and port the smallest complete customer-facing vertical slice—project/workspace persistence—against the isolated Neon PostgreSQL branch, including tenant-negative tests and restart durability. Only after that slice passes should the remaining repositories be migrated in dependency order.
