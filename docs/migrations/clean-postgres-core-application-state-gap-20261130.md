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

The Render staging API still opens `DB_FILE` through `openDatabase()` for local session/auth compatibility and legacy endpoints. With the cloud project gate enabled, project CRUD, membership and workspace-document paths now use Supabase, but assets, creative-artifact backfill, workflows, timelines, reviews, approvals and other legacy operations still require durable-path acceptance. A clean Neon queue database alone does not remove the Free Render ephemeral-filesystem risk for those remaining records.

## Required next batch

1. Define Neon-native project, membership, workspace-document, asset, workflow, timeline and evidence schemas with owner-scoped RLS.
2. Implement transaction-scoped repositories that set `app.owner_id` locally on each checked-out connection.
3. Add integration tests for owner/member authorization, optimistic revisions, asset ownership and storage-path binding.
4. Route the actual API endpoints through those repositories behind an explicit staging-only feature gate.
5. Move approval creation and status reads off the SQLite bridge.
6. Prove API and worker use the same durable asset/project identities before connecting Render staging.
7. Keep SQLite fallback disabled for the Neon staging path only after full route and worker acceptance; leave production unchanged.

Do not describe the clean PostgreSQL database as a complete application cutover until this state migration and API routing are complete.

## Existing Supabase staging application database discovered

A separate, already-provisioned Supabase staging project contains the core application schema. It should be used as the durable application-state store rather than duplicating those tables into Neon without a clear reason.

Verified read-only:
- Project: `Executive Visuals Staging`
- Project ref: `ceqghiznfcwntvhmtfkm`
- Organization plan: Free
- Status: `ACTIVE_HEALTHY`
- PostgreSQL: 17.12
- The `executive_visuals` schema has the core projects, memberships, workspace documents, assets, workflows, workflow runs, node runs, jobs, job events, timelines, reviews, consents, video approvals, billing and audit tables.
- Core project/asset/workflow/timeline tables have RLS policies. `anon` has no schema usage; `authenticated` has table access governed by the policies.
- The private `executive-visuals-media` Supabase bucket exists with a 50 MiB upload limit.
- Core user/customer tables are empty; only approved reference/configuration seed rows are present.

The architecture should therefore be hybrid, not a blind copy of all application tables into Neon:
- Supabase staging: authenticated application state, projects, collaboration, asset metadata, timeline/workspace records and the existing RLS policies.
- Neon staging: durable worker queue, provider submission lifecycle, financial settlement RPCs and private generated-media object storage.
- Both systems must use the same authenticated owner/project identities and a single private object-storage target for generated assets.

## Remaining runtime wiring gap

The repository already has Supabase-backed repositories and API adapters, but several paths still depend on the local SQLite database:
- `CLOUD_PROJECTS_POSTGRES_ENABLED` remains an explicit gate. When enabled, its authorization callback now reads durable Supabase project ownership and membership.
- Project collection/detail CRUD and member-management routes now bypass SQLite project and membership rows. The legacy `cloudProjectMirror` remains instantiated for other consumers and must be audited before it can be removed.
- Workspace documents and research imports now use Supabase. Creative-artifact backfill, asset listing/upload, workflow/timeline/review state, approvals and other project-scoped routes still need end-to-end persistence review.
- `CLOUD_TIMELINE_API_ENABLED`, `CLOUD_MEDIA_JOBS_API_ENABLED`, `CREATIVE_ARTIFACTS_POSTGRES_ENABLED` and related flags are separate gates; they must be validated as one staging configuration.
- Neon worker outputs are stored in Neon Object Storage. The cloud timeline API must use `CLOUD_MEDIA_STORAGE_PROVIDER=neon` when the Neon execution path is enabled; otherwise generated outputs can be written to one bucket and read from another.

A source guard now enforces that Neon execution and the API use the same Neon storage provider, endpoint, bucket and region. This does not yet prove an upload/download round-trip.

The Supabase linter reports 92 RLS-enabled tables with no policies (informational, default-deny for authenticated users), three Auth RLS initialization-plan warnings, and unindexed foreign-key/unused-index notices. No critical security finding was returned in this inspection. These admin/financial tables must remain inaccessible to ordinary authenticated users unless a specific policy is reviewed and approved.

## Batch 2 — durable project membership and listing

The cloud project path has been advanced so project access and shared-project discovery are sourced from Supabase rather than local SQLite membership rows:
- Added a repository-level `getAccess({ownerId, projectId})` that reads the durable project owner and `project_members.role` from Supabase.
- The cloud project repository's authorization callback now calls that durable access lookup; local SQLite membership is no longer consulted for cloud project authorization.
- The repository's project list now includes the role attached to each shared project membership.
- The cloud project mirror returns shared durable projects to the caller without hydrating them into the requesting user's local owner-project mirror.
- The `GET /api/projects` cloud-backed path now uses the durable listing only and no longer runs a SQLite shared-membership query.

Tests cover owner/editor/denied membership resolution and ensure shared projects are returned without creating local mirror rows. Remaining local dependencies are still present in project mutation/membership-management and other project-scoped API routes; this batch does not claim complete application-state migration.

## Batch 3 — durable membership reads

The project-members endpoint now reads membership records from Supabase and resolves member email identities through the server-only Supabase Auth Admin user-by-ID endpoint. This keeps identity resolution on the trusted server and avoids attempting to expose the protected Auth schema through PostgREST.

Until the durable membership write/audit path is implemented, POST and DELETE membership mutations are explicitly blocked when cloud projects are enabled. The API returns `CLOUD_PROJECT_MEMBERSHIP_WRITE_NOT_READY` rather than silently changing only SQLite. The legacy local path remains unchanged when cloud projects are disabled.

The server key resolver prefers the modern `SUPABASE_SECRET_KEY` and retains `SUPABASE_SERVICE_ROLE_KEY` only for transition compatibility. The key remains server-only.

## Batch 4 — direct durable project lifecycle

The cloud-enabled project collection and detail API paths now use the Supabase project repository directly rather than hydrating or authorizing through the SQLite project mirror:
- Collection GET lists owned and shared projects from Supabase.
- Collection POST creates a project in Supabase and records a durable audit event.
- Detail GET resolves project ownership/membership and reads the durable record.
- Detail PUT uses the Postgres optimistic revision check and records an audit event.
- Detail DELETE uses soft archival in Postgres and records an audit event.
- Legacy local behavior remains available only when the cloud project repository is disabled.

This removes the SQLite project-row dependency from those cloud-enabled routes. Other project-scoped routes (workspace documents, research import, assets, creative artifacts, timelines, reviews and workflow operations) remain separate migration work and are not represented as complete.

## Batch 5 — atomic durable membership management

Added `supabase/migrations/20261130110000_atomic_project_membership_management.sql` and applied the additive migration to the canonical free Supabase staging project only.

The new `executive_visuals.manage_project_membership` RPC:
- Locks the active project row before validating ownership and changing membership.
- Restricts operations to the project owner, supported roles and non-owner members.
- Supports idempotent add/role-change/remove operations.
- Writes the corresponding `audit_events` row in the same database transaction.
- Is `SECURITY DEFINER` with a pinned search path and explicit schema-qualified table references.
- Revokes execution from PUBLIC, anon and authenticated; grants execution only to service_role.

Staging introspection verified the function owner is postgres, SECURITY DEFINER is enabled, service_role can execute, and authenticated/anon cannot. No customer or project rows were created or modified during this verification.

The API resolves an existing registered member through the server-only Supabase Auth Admin list-users endpoint, checks an exact case-insensitive email match, and calls the atomic RPC. It does not create Auth users or send invitations; unregistered addresses receive a not-found response. Email invitation delivery remains future work.

## Batch 6 — durable workspace documents and research imports

The cloud-enabled project workspace API now reads and writes `executive_visuals.project_workspace_documents` rather than the local SQLite document table:
- Workspace GET reads the durable JSON document, revision and update timestamp.
- Workspace PUT enforces owner/editor access, validates the sanitized document, and uses a conditional revision update.
- First-save creation uses the unique project key; concurrent first writes fail as revision conflicts rather than overwriting.
- Research import now reads the durable workspace document, validates the supplied revision, appends the imported source and extracted record, and saves through the same durable repository.
- Workspace saves and research imports append durable project audit events.
- The legacy SQLite implementation remains only when cloud project persistence is disabled.

Repository tests cover empty-document reads, initial durable writes and stale revision rejection. This does not migrate other project-scoped records such as assets, timeline state, reviews, workflows or creative artifact backfill.

## Batch 8 — unify project identity across cloud media

The cloud Asset Library, timeline and review repositories already use the `executive_visuals` Postgres schema and private storage boundary. The remaining integration risk was duplicated project repository construction: the cloud media service created its own project repository and authorization adapter even when the main API had already initialized the canonical repository for the explicit `CLOUD_PROJECTS_POSTGRES_ENABLED` gate.

This batch removes that split:
- `createCloudTimelineService` accepts an injected project repository and uses it instead of constructing a second one.
- `createCloudTimelineApi` accepts the canonical repository and authorization callback.
- When durable cloud projects are enabled, API startup passes the same repository instance and owner/editor/member authorization callback to cloud media routes.
- Timeline writes, asset authorization and review context therefore resolve project access through the same canonical Postgres project and membership records used by project CRUD.
- When the feature gate is disabled, the pre-existing independently configured cloud media behavior is unchanged.

Added service-level contract tests and included them in `verify:cloud-queue`. This is a code integration batch, not proof that the Render staging environment has the required feature flags, private bucket or successful upload round-trip. The timeline workspace already uses `/api/cloud/assets`, `/api/cloud/timelines` and `/api/cloud/reviews` when its Cloud mode is selected; its Local mode continues to use the legacy SQLite endpoints. The cloud-mode path must be the supported path for durable project production, and the UI must not imply that Local mode survives a Render restart.

## Batch 9 — make creative artifacts work with cloud-only projects

The first artifact persistence implementation still assumed every project had a matching local SQLite `projects` row. That assumption breaks the intended recovery model: after moving the canonical project record to PostgreSQL, creative direction and storyboard endpoints could reject the project or attempt to save into ephemeral SQLite.

This batch closes that split:
- Added `resolveDurableCreativeArtifactProject`, which resolves project owner, metadata and access role from the canonical cloud project repository.
- Creative direction and storyboard generation now resolve owner/editor access from PostgreSQL when `CLOUD_PROJECTS_POSTGRES_ENABLED=true`.
- Creative artifact revision writes and artifact history reads use the same durable project identity.
- Legacy artifact backfill imports only matching local project artifacts when they exist. A cloud-only project with no SQLite project row is a valid empty-backfill case; no local project row is required.
- When durable cloud projects are enabled but the PostgreSQL creative-artifact store is not configured, artifact operations fail closed with `CREATIVE_ARTIFACT_POSTGRES_REQUIRED`; they do not silently write to SQLite.
- Added role/identity tests for owner, editor, reviewer, viewer, missing membership and mismatched project identity. Included them in `verify:creative-artifacts`.

This is application routing and authorization integration, not evidence of a completed live data migration. Existing SQLite-only projects still need controlled artifact backfill after their project records are represented in the canonical cloud database. The Render staging feature flags must remain disabled until the matching Supabase server key and private-storage checks are verified. Production remains untouched.

- Creative direction, storyboard creation and storyboard revision events now write audit records through the canonical cloud project audit repository when cloud projects are enabled; they no longer rely solely on ephemeral SQLite audit rows.
- Artifact append and audit append are still separate HTTP/database operations, not one atomic transaction. A future hardening pass must add a transactional artifact-plus-audit RPC or an outbox before claiming atomic audit completeness.

## Batch 10 — canonical project authorization for Neon approval dispatch

The Neon staging approval dispatch previously evaluated its project-write callback synchronously. That was compatible with the legacy SQLite permission helper, but it could not safely consume the asynchronous canonical PostgreSQL project-membership repository used by Cloud projects. A Promise-returning authorization callback would be treated as a denial in one path, while the cancellation path already awaited its callback.

This batch:
- Adds an explicit asynchronous `authorizeProjectWrite({ ownerId, projectId })` boundary to the Neon staging dispatch.
- Awaits that boundary before copying/queuing a pending approval and before cancelling a queued job.
- Wires cloud-project mode to the canonical PostgreSQL membership repository and accepts only `owner` or `editor` roles.
- Keeps the legacy synchronous SQLite authorization callback only when cloud-project mode is disabled.
- Routes staging dispatch audit events through the durable cloud project audit repository in cloud-project mode; legacy mode retains its SQLite audit writer.
- Awaits audit persistence before returning a successful dispatch response.
- Adds tests for asynchronous allow/deny decisions on approval submission and cancellation.

This closes an authorization integration gap; it does not yet remove the local SQLite approval source record used by the approval-copy bridge. A later migration must make the immutable approval record itself originate from the durable project/approval path before the legacy approval table can be retired. No production deployment, provider submission or database migration is performed by this code-only batch.
