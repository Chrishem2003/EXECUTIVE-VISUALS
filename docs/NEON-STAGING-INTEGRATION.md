# Neon staging integration — guarded bootstrap

## Current live state — 3 December 2026

The connected isolated Neon project was rechecked against the live branch and database:

- Project: **Executive-Visuals-Staging-Isolated** (`hidden-boat-85273783`), Free plan, PostgreSQL 18, AWS `us-east-2`.
- Target branch: **staging** (`br-rapid-cherry-bemy096c`), Ready and default; database: `executive_visuals`.
- Object Storage is enabled; canonical bucket `executive-visuals-media` exists and is private. Read/write storage credentials exist; no credential secret was retrieved.
- The legacy ledger `executive_visuals.schema_migrations` recorded `0001`–`0013`. All 13 stored Git blob SHA values matched the repository migration files exactly.
- The canonical runner ledger `executive_visuals_meta.schema_migrations` was bootstrapped with the SHA-256 checksums and original applied timestamps for `0001`–`0013`.
- Migrations `0014`–`0023` were applied successfully on 3 December 2026, one transaction per migration, and each successful migration was recorded in the canonical ledger. The ledger now contains a continuous `0001`–`0023` history.
- A copy-on-write, no-compute backup branch was created immediately before the migration batch: `pre-workflow-migrations-0014-0023-backup-2026-12-03` (`br-odd-shape-bei30sk3`). The Free plan's manual snapshot limit was reached, so this branch is the pre-migration rollback reference.
- The existing API and worker login roles and their expected group memberships were verified before applying the runtime grants.

**Post-migration finding — cleanup worker remains gated:** live privilege inspection found that `executive_visuals_worker_login` has direct `SELECT` access to `workflow_asset_upload_intents`, inherited from the schema's default table privileges. The cleanup worker readiness contract requires no direct `SELECT` or `DELETE` on this internal intent table; all lifecycle operations must use the lease-fenced SECURITY DEFINER RPCs. Batch 269 adds migration `0024_revoke_cleanup_worker_upload_intent_read.sql` and regression coverage. This migration is source-controlled but has **not** been applied. Do not activate the cleanup worker until 0024 is separately approved, applied and its live privilege check passes.

**Runtime table-permission discovery — Batch 273:** Read-only live privilege inspection on 3 December confirmed that the API login can directly SELECT the four internal workflow tables (`workflow_assets`, `workflow_runs`, `workflow_node_runs`, `workflow_cancellation_requests`), while the worker login can SELECT all four plus `workflow_asset_upload_intents`. No direct DELETE grant was found on upload intents. This is the precise gap addressed by migrations 0024 and 0025. Both migrations remain source-controlled and unapplied; the live ledger remains at 0023.

**Batch 273 implementation:** Added `scripts/verify-neon-staging-migration-target.mjs` to require the exact approved database name and Neon hostname, a direct non-pooled TLS connection, the canonical migration ledger at exactly version 0023, a contiguous history and matching SHA-256 checksums for every applied migration, and exactly versions 0024–0025 pending. Added `scripts/verify-neon-staging-runtime-privileges.mjs` to verify both runtime roles, five protected tables, no direct SELECT grants, no cleanup-worker DELETE grant on upload intents, no inherited default SELECT grants, and a final migration ledger at version 0025.

The manual-only workflow `.github/workflows/neon-staging-apply-security-migrations.yml` is restricted to the staging integration branch and protected `staging` environment. It requires the typed confirmation `APPLY-0024-0025-TO-STAGING`, uses only `NEON_STAGING_DATABASE_URL_UNPOOLED` plus exact host/database allow-list variables, runs the preflight before the migration runner, and performs live privilege verification after application. It does not run on push or pull request. The workflow has **not** been dispatched; no migration has been applied by Batch 273. Do not activate the cleanup worker until both migrations and the post-apply privilege checks succeed.

**Batch 276 merged — read-only storage CORS inspection:** PR #1099 adds a manual, staging-only inspection workflow for the private bucket's live CORS configuration. Its exact-head quality, PostgreSQL migration, financial and billing CI workflows all passed. The PR was merged without dispatching the inspection workflow; the live CORS policy remains uninspected and unchanged.

**Batch 277 — SECURITY DEFINER search-path hardening:** A read-only live PostgreSQL 18 catalog audit found 57 SECURITY DEFINER routines in `executive_visuals`. All are owned by `executive_visuals_owner`, and none currently grants EXECUTE to PUBLIC. Twenty-seven routines set `search_path=pg_catalog, executive_visuals` without explicitly placing `pg_temp` last. Seven use an empty search path, which also does not exclude the session's temporary schema: PostgreSQL still searches `pg_temp` first unless it is explicitly listed. Twenty-three already place `pg_temp` last. Thus 34 routines need correction. PostgreSQL documents that temporary schemas are searched before ordinary schemas unless `pg_temp` is explicitly placed last; this matters for SECURITY DEFINER routines because they execute with owner privileges. See the official [CREATE FUNCTION security guidance](https://www.postgresql.org/docs/current/sql-createfunction.html).

Batch 277 adds migration `0026_harden_security_definer_search_paths.sql`, which changes the 27 schema-path routines to `pg_catalog, executive_visuals, pg_temp` and the seven empty-path routines to `pg_catalog, pg_temp`, and aborts if any privileged routine remains without an explicit `pg_temp`-last path. A disposable-PostgreSQL integration check verifies every SECURITY DEFINER routine, owner identity, absence of PUBLIC EXECUTE, and safe search paths.

**Runtime table-access/RLS audit — Batch 277:** A broader read-only ACL audit found that the API and worker logins also have direct `SELECT`, `INSERT` and `UPDATE` privileges on `localization_locales`, `provider_audio_submissions` and `vector_design_artifacts`. Unlike the workflow execution tables, all three have both RLS enabled and FORCE RLS, with owner-scoped `USING` and `WITH CHECK` policies bound to the backend's `app.owner_id` setting. The API and worker roles have schema USAGE but no schema CREATE, and neither has superuser, BYPASSRLS, CREATEROLE or CREATEDB. Batch 277 extends the staging verifier and disposable-PostgreSQL acceptance suite so direct runtime table access is allowed only where forced RLS and owner-scoped policies are present. The owner connection remains a separate privileged migration identity; no role attributes were changed.

The migration runner now accepts an explicit maximum migration version. The original 0024–0025 workflow is capped at version 25; a separate manual-only workflow for 0026 requires the exact confirmation `APPLY-0026-TO-STAGING`, verifies the live ledger is exactly 0025 before applying, caps execution at 26, and checks the post-migration ACL and search-path posture. Neither workflow has been dispatched by Batch 277. Live Neon remains at migration 0023; migrations 0024–0026 remain unapplied. No production or paid resource is changed.

**Batch 273 merged — guarded security migrations:** PR #1096 merged after all exact-head CI checks passed. The PostgreSQL 17/18 fresh-install migration suite applies migrations 0024 and 0025 on disposable CI databases and verifies their checksums and runtime ACLs. The live Neon staging ledger intentionally remains at 0023; the manual staging workflow has not been dispatched.

**Batch 274 merged — real asset tenant-isolation acceptance:** PR #1097 merged after the full quality suite and PostgreSQL 17/18 migration acceptance passed. The new disposable-Postgres integration script registers two separate tenant assets through the granted RPC, switches to the actual API and worker roles, verifies owner/project-scoped list/get behavior, proves cross-tenant reads return no rows, attempts forbidden direct table reads, and checks cleanup-worker and default-privilege ACLs. These tests ran only against ephemeral CI databases. Live Neon remains unchanged; the direct SELECT privilege gap is still present until the separately gated 0024/0025 workflow is approved and dispatched.

**Batch 275 — receipt-producing private-storage acceptance:** The existing round-trip script can now write its verified JSON receipt to a caller-selected temporary path using exclusive file creation and mode 0600. The manual workflow is restricted to the staging integration branch and protected `staging` environment, requires typed confirmation `RUN-STAGING-PRIVATE-STORAGE-ACCEPTANCE`, performs only a random temporary upload/read/download/cleanup in the private staging bucket, and uploads the non-secret receipt as a seven-day GitHub Actions artifact. The workflow has not been dispatched and no storage object has been created by this batch. The artifact contains the endpoint, bucket, origin and acceptance booleans, never storage credentials. After operator review, its JSON value can be supplied as `NEON_WORKFLOW_ASSET_ACCEPTANCE_RECEIPT` to the isolated staging runtime. This does not automatically update Render or deploy any service.

**Object Storage CORS discovery — Batch 272:** Neon documents that a bucket provisioned through its tooling can start with a wildcard CORS rule allowing every origin, header and common method. The live bucket is confirmed private, but private bucket access and browser-origin policy are separate controls. The new manual-only workflow `.github/workflows/neon-storage-cors-configure.yml` replaces that broad rule with the exact HTTPS origin in the protected staging environment, methods GET/HEAD/PUT, and the minimum upload headers used by the signed upload contract. It requires an explicit boolean confirmation and is restricted to the staging integration branch. The workflow has **not** been dispatched; the bucket's current CORS rule has not been changed. After configuring CORS, run `neon-storage-roundtrip-acceptance.yml` to verify the actual browser preflight, create-only upload, anonymous-read denial, authenticated read-back, signed download and cleanup. See [Neon S3 compatibility — CORS](https://neon.com/docs/storage/s3-compatibility#cors).

**Branch protection limitation:** Neon rejected a protection change because the Free plan's protected-branch quota is already full. The staging and backup branches remain unprotected; neither was deleted or reset. The pre-migration backup branch remains available.

**Still not proven by this migration batch:** a real private-storage browser upload/download round-trip, tenant-isolation acceptance against actual storage, and live cleanup worker operation. Schema presence and unit/integration CI are not substitutes for those acceptance tests.

**Render staging deployment discovery (read-only, 3 December 2026):**

- The existing `executive-visuals-cloud-staging` resource is a Free **web service**, not a background worker. It is configured to follow `feat/batch-178-179-staging-integration-2026-11-30`, has auto-deploy disabled, and its latest live deployment is commit `240459efea2e78a006f6332402ba5d322d593dd1` from 30 November.
- The Render workspace contains no dedicated Executive Visuals background-worker service and no Render Postgres instance. The current Free staging API process starts with `node server/index.mjs`; recent logs show the SQLite experimental warning and periodic SIGTERM after Free-service idle periods. The current health-response code on that deployed branch reports `database: sqlite` and `storage: local-disk`.
- No worker startup log was found for the staging service. The optional embedded Neon worker exists in code but remains disabled by default and requires the explicit in-process/runtime/dispatch gates plus separate worker database and private-storage credentials.
- The production `EXECUTIVE-VISUALS` service remains on `main` with auto-deploy enabled. No production service settings, environment variables or deployments were changed during this work.

Do not enable the Neon runtime or worker release gates merely because migrations are present. First complete migration 0024 after approval, pass the private-storage acceptance workflow, align the Render staging branch with the verified staging integration commit, and configure the staging API and worker identities through Render's Environment page. Keep the release-ready flag false until worker startup, lease recovery and a controlled private-output round-trip have been observed.
**Safety record:** only the approved isolated `staging` branch was changed by migrations `0014`–`0023`. No production database, Render deployment, production secrets, paid resource, bucket, or storage credential was changed. The backup branch was created before the migrations and has no compute endpoint.

**Migration runner compatibility:** the runner previously used `executive_visuals_meta.schema_migrations`, while this branch had only the legacy `executive_visuals.schema_migrations` table. Batch 268 adds guarded adoption that requires a contiguous prefix, exact Git blob hashes, valid timestamps and no canonical-ledger conflicts. The verified legacy history was adopted before migrations 0014–0023 were executed.


## Historical provisioning notes (28 November 2026 — superseded by the live state above)

The active isolated project is **Executive-Visuals-Staging-Isolated**:

- Neon project ID: `hidden-boat-85273783`
- Organization ID: `org-bold-silence-63832606`
- Region: `aws-us-east-2`
- PostgreSQL: 18.7
- Default branch: `staging` (`br-rapid-cherry-bemy096c`)
- Database: `executive_visuals`
- Read-write endpoint: `ep-floral-bird-bew4kq75`
- Compute: fixed 0.25 CU
- Free-plan scale-to-zero: account returned `suspend_timeout_seconds=0`, which selects the plan default; Neon documents five minutes of inactivity for Free.

The branch was initially created in a new project with no parent branch. At that initial provisioning point it had no application tables; that historical condition is superseded by the live migration state recorded above. No production data was copied.

**Important:** Older sections below describe the earlier Neon branch bootstrap and the legacy `executive-visuals-staging` name. Do not run the legacy bootstrap workflow against this new project. The current runtime now accepts the actual `staging` branch and binds a real pooled connection URL to the exact approved endpoint ID and database name. Runtime activation remains disabled until migrations, role grants and private storage are separately reviewed and completed.


**Historical status at the time:** repository-side preparation only. The current live state is recorded above. No Neon project, branch, database, Data API, bucket, credential, or Render setting is created or changed by adding this document or workflow.

## Why this is manual-only

The Neon GitHub integration normally makes these repository values available:

- Repository variable: `NEON_PROJECT_ID`
- Repository secret: `NEON_API_KEY`

The integration does not by itself configure the Render application, apply this repository's SQL migrations, enable the Neon Data API, create a private object-storage bucket, or make the current Supabase-backed worker compatible with Neon.

Official references:

- [Neon GitHub branching workflow](https://neon.com/docs/get-started/workflow-primer)
- [Neon create-branch GitHub Action](https://github.com/neondatabase/create-branch-action)
- [Neon Data API security](https://neon.com/docs/data-api/get-started)
- [Neon plans and quotas](https://neon.com/docs/introduction/plans)
- [Neon Free quota FAQ](https://neon.com/docs/faqs/free-plan-limits-and-quotas)
- [Neon Object Storage](https://neon.com/docs/storage/overview)

## Free-plan capacity — conservative planning values

Neon's current public documentation is inconsistent on the PostgreSQL storage allowance: the Free-plan FAQ says **1 GB per project**, while the plans page still contains a **0.5 GB per project** statement. Until the account console confirms the allowance for this project, plan against 0.5 GB and treat 1 GB as unconfirmed.

| Resource | Public Free allowance / constraint |
| --- | ---: |
| Monthly plan price | $0 |
| Projects | 100 |
| Branches | 10 per project |
| PostgreSQL storage | 1 GB/project in current FAQ; older plans page still says 0.5 GB; 20 GB account-wide |
| Compute | 100 CU-hours/project/month |
| Maximum autoscaling | 2 CU (approximately 8 GB RAM) |
| Scale-to-zero | After 5 minutes; cannot be disabled on Free |
| Public network transfer | 5 GB/project/month, shared by Postgres, Object Storage and Functions |
| Object Storage | 5 GB/project |
| Object Storage API | S3-compatible; private buckets supported |
| Object storage egress | Counts toward the shared project transfer allowance |

The Free allowance is suitable for integration testing and low-volume staging, not a media-production workload with large video files. The 5 GB object store and 5 GB shared transfer allowance are the practical bottlenecks.

## Workflow safety contract

`.github/workflows/neon-staging-bootstrap.yml` is deliberately `workflow_dispatch` only. It:

1. Requires an explicit boolean confirmation.
2. Requires the GitHub integration's `NEON_PROJECT_ID` variable and `NEON_API_KEY` secret to exist.
3. Creates only the branch `executive-visuals-staging` from a parent named `staging-base`.
4. Does not fall back to the Neon default branch.
5. Fails if the target branch already exists rather than silently reusing it.
6. Never prints, uploads, or stores the database connection URI.
7. Does not apply migrations, enable Data API, create buckets, or modify Render settings.

**Before running it:** verify in the Neon Console that the connected Neon project is dedicated to Executive Visuals staging, and that `staging-base` exists and contains no production/customer data. If that parent does not exist, stop; do not substitute `main`, `production`, or another unverified branch.

The workflow uses the Neon create-branch Action pinned to commit `fb620d43d4c565abaf088b848a4e28e5c4ea4d9c` (v6).

## Compatibility gap that must be resolved before application connection

The current cloud worker uses Supabase-specific REST conventions:

- `apikey` and `Authorization: Bearer <service-role-key>`
- PostgREST `/rest/v1` table and RPC routes
- Supabase schema profile headers
- Existing RPC names for queue leasing, submission idempotency, and customer-credit settlement

Neon's Data API is also PostgREST-compatible, but its authorization model is JWT + PostgreSQL GRANT/RLS. It is **not** a drop-in replacement for a Supabase service-role key. The Data API documentation explicitly states that the endpoint has no independent permission layer and that all access is determined by PostgreSQL grants and RLS.

The safer server-side design is to add a separate Neon/PostgreSQL adapter using a server-only pooled connection string and a least-privilege database role, then port and test the required schema/functions. Keep the existing Supabase adapter intact. Do not put a Neon API key or database URL in Vite/browser variables.

## Storage compatibility gap

The asset service now includes a dedicated `neon-object-storage.mjs` adapter and accepts `CLOUD_MEDIA_STORAGE_PROVIDER=neon`. It uses path-style S3 requests and AWS Signature Version 4, matching Neon documentation. It supports private uploads, streaming file uploads, short-lived presigned GET URLs, object deletion, readiness checks, and streamed size/content-type/SHA-256 verification.\n\nThe adapter does not create buckets or credentials. It requires a bucket to exist on the selected branch and server-only environment values: `NEON_STORAGE_ENDPOINT`, `NEON_STORAGE_REGION`, `NEON_STORAGE_ACCESS_KEY_ID` (Neon `token_id`), `NEON_STORAGE_SECRET_ACCESS_KEY` (Neon `s3_secret_access_key`), and `NEON_STORAGE_BUCKET`. It also accepts Neon standard `AWS_ENDPOINT_URL_S3`, `AWS_REGION`, `AWS_ACCESS_KEY_ID`, and `AWS_SECRET_ACCESS_KEY` names. Issue a credential with both `storage:read` and `storage:write` scopes for server-side upload, download signing and deletion. Never expose these values to the browser.\n\nCurrent adapter upload size defaults to 250 MiB, intentionally below the Neon single-PUT maximum and the application's existing media upload policy. Neon supports S3 path-style addressing only; the adapter uses the branch endpoint exactly as returned by Neon. The existing canonical bucket contract remains `executive-visuals-media`; the adapter refuses a custom bucket until metadata and cleanup contracts support configurable bucket identifiers.\n\nThis is a storage-provider integration only: cloud asset metadata, authorization and publication RPCs still use the existing Supabase repository boundary. It does not make the video worker or database layer Neon-compatible, and it does not enable Neon in any deployed environment.

The existing canonical bucket contract also expects `executive-visuals-media`. Any Neon bucket adapter must preserve that logical bucket contract or introduce a reviewed migration for configurable bucket identifiers. No existing storage provider should be switched automatically.

## Connected Neon account — read-only verification (19 November 2026)

The connected Neon account was inspected without changing resources:

- Project: `Executive-Visuals Pro` (`dawn-credit-96457353`), Free plan.
- Branch chain: `production` → `staging-base` → `executive-visuals-staging`.
- The application staging branch is currently `br-cool-meadow-befe3yf4`; its parent is `staging-base`, and its initialization source is `parent-data`.
- The staging branch is **not data-isolated or sanitized yet**. It inherits its parent's data lineage; do not connect application traffic or run migrations until a reviewed sanitization/empty-staging plan is approved.
- The branch record is `ready`, but read-only database structure inspection returned `endpoint not found`; no usable database endpoint was confirmed.
- Neon Object Storage reports enabled on the branch, but the branch currently has **no buckets**.
- No database migrations, buckets, credentials, endpoints, compute resources or application settings were created or changed during this inspection.

This evidence supersedes any assumption that a ready branch record means the application database is reachable or safe for staging. The staging release gate remains blocked until database connectivity, data isolation, private bucket configuration and worker execution are independently verified.

## Current repository implementation

- `server/neon-object-storage.mjs` — server-side Neon S3-compatible adapter.
- `server/cloud-asset-service.mjs` — explicit `neon` provider selection; existing Supabase/R2/B2 providers remain available.
- `server/tests/neon-object-storage.test.mjs` — request signing, path-style addressing, signed downloads, streamed upload, integrity verification, deletion and path validation tests.
- `npm run verify:neon-storage` — focused adapter and composition test command.

These tests use mocked S3 responses. They prove the local adapter contract, not live Neon credentials, bucket provisioning, or deployed connectivity.

## Atomic video enqueue — migration 0006

Migration `0006_atomic_video_enqueue.sql` adds `enqueue_video_generation_job_v1`, a single transaction boundary for application admission:

- It creates/replays the `video.generate` job through the owner-scoped idempotent queue admission function.
- It reserves the approved provider budget and customer credits before the transaction can commit.
- The durable input must include the exact provider, model and SHA-256 request hash used by the approval.
- Credit reservation idempotency is derived from the durable job UUID, so a replay cannot create a second charge.
- A reservation conflict, expired/invalid approval, disabled policy or insufficient credit balance aborts the entire transaction, including the new job and enqueue event.
- The new `server/neon-postgres-video-enqueue.mjs` adapter validates identifiers, request evidence and reservation bounds before calling the RPC.
- `createNeonStagingRuntime()` exposes this as `runtime.videoEnqueue` and includes its read-only readiness probe in the overall staging gate.
- `server/tests/neon-postgres-video-enqueue.test.mjs` covers adapter validation and receipts. `scripts/verify-neon-video-enqueue-postgres.sql` exercises real PostgreSQL admission, exact replay, changed-reservation rejection and rollback on insufficient credits.

The GitHub Actions disposable PostgreSQL workflow now applies migration 0006 and runs the new integration script. `createCloudVideoEnqueue()` also accepts an explicitly supplied `videoEnqueueAdapter`; in that mode the existing provider/model/capability, request-hash, quote and budget-ceiling validation remains in place, then admission is sent to the Neon atomic RPC without requiring Supabase REST credentials. The caller must supply server-quoted `reservedCredits`; client-supplied credit quantities are not trusted. The current `server/index.mjs` approval-dispatch route is still wired to the legacy Supabase approval/job repositories and does not instantiate this Neon adapter yet. This does not switch the live Supabase enqueue route. A staging-specific approval/repository bridge, verified identity/authorization integration and explicit cutover plan remain necessary before Neon can receive user traffic.

## Multi-shot approval bridge — migration 0007

Migration `0007_video_approval_bridge.sql` adds durable Neon-side mirrors for the existing server-approved production snapshot and its individual shots. It does not replace the local approval record or the verified Supabase identity boundary.

- `server/neon-postgres-video-approvals.mjs` implements owner/project-scoped approval registration, immutable replay checks and durable per-shot enqueue.
- Each shot receives a deterministic SHA-256 request hash and stable idempotency key derived from the approval ID and shot index.
- Each shot's server-quoted customer-credit amount and budget-approval ID are persisted before admission. Retries reuse those exact values instead of issuing a new approval or changing the credit quote.
- The bridge runs the entire multi-shot admission batch in one PostgreSQL transaction. If any shot fails budget or customer-credit reservation, all newly admitted jobs and reservations in that batch roll back.
- Each shot is admitted through `enqueue_video_generation_job_v1`, preserving the existing atomic job + provider-budget + customer-credit reservation boundary.
- `createNeonStagingRuntime()` exposes `runtime.videoApprovals` only when the host supplies a server-side `quoteCustomerCredits` policy. Readiness reports `applicationDispatchReady` separately from base database/worker readiness.
- The quote policy is intentionally injected and must be deterministic, synchronous and server-owned. No customer-credit conversion rate is guessed or accepted from a browser request. A production/staging host must explicitly define its conversion policy before dispatch can be enabled.
- The disposable PostgreSQL workflow applies migration 0007 and verifies the approval/shot tables, indexes, foreign keys and required enqueue/financial functions.

The authenticated approval route is now wired through an explicitly gated staging composition:
- `server/neon-staging-application-runtime.mjs` creates the Neon runtime only when `NEON_STAGING_APPLICATION_DISPATCH_ENABLED=true`, `NEON_STAGING_RUNTIME_ENABLED=true`, and the exact branch name is `executive-visuals-staging`.
- The composition requires the existing Supabase authentication boundary and the application's project-write authorization callback. It does not replace Supabase identity or enable provider execution.
- Startup performs a read-only readiness check and refuses to start this route unless migrations, queue, financial controls and approval tables all pass `applicationDispatchReady`.
- The server-owned customer-credit conversion must be explicitly configured with `NEON_CUSTOMER_CREDITS_PER_USD` as an integer. The current policy accepts USD quotes only, uses integer arithmetic, and rejects missing or out-of-bounds rates; it never trusts browser-supplied credit quantities.
- `server/index.mjs` routes the existing `POST /api/video-production-approvals/:id/submit` endpoint through the Neon bridge when the feature flag is enabled. The legacy Supabase dispatch remains the default when it is disabled. The runtime pool is closed during graceful shutdown.
- The bridge only admits jobs to the durable Neon staging queue. It does not call providers or start a worker.
- `server/neon-postgres-queue.mjs` now provides owner-scoped job and event reads. The authenticated `GET /api/neon-staging/video-generation-jobs/:id` endpoint returns a minimal status projection, bounded lifecycle events and successful asset IDs without exposing lease tokens, raw job input or provider task credentials.
- The Video Studio's workflow-run approval route (`POST /api/workflows/:id/run/approve`) still uses the existing `cloudTimelineApi`/Supabase quote and approval path. It has **not** been migrated to Neon by this change. The new Neon application dispatch currently covers the direct `/api/video-production-approvals/:id/submit` path and its separate status endpoint only.
- Provider execution, private asset publication, actual-cost reconciliation and live Neon branch verification remain separate release gates.

This is now application-route integration with unit coverage and disposable PostgreSQL CI, not a live Neon deployment. No migration has been applied to the connected Neon project, no storage bucket or credentials have been provisioned, and the Render environment has not been changed.

## Pre-ingestion customer-credit settlement — migration 0005

The existing video executor settles customer credits after provider usage is authoritatively measured but before generated outputs are ingested into private storage. Migration `0005_pre_ingestion_credit_settlement.sql` now gives the Neon adapter the same explicit `settleJob` contract:

- `settle_video_generation_customer_credits_v1` validates the owner/job/provider scope, requires a durable submitted provider task matching the evidence ID, and checks the active budget and credit reservations.
- Customer-credit settlement is idempotent: replaying the same measured usage evidence returns the original settlement; a different amount or evidence tuple is rejected.
- The final financial closeout accepts an already-settled customer-credit reservation, but still requires the provider budget reservation to be active and settles provider cost exactly once.
- A settled customer-credit reservation cannot be released as a failed/no-charge job. Only a still-reserved credit reservation can be released, and only with verified no-charge/no-submission evidence.
- The adapter method is named `settleJob` to match the current worker's customer-credit interface.

The disposable PostgreSQL integration now exercises pre-ingestion settlement, exact replay and subsequent worker finalization. This resolves one known accounting contract mismatch; it does **not** complete worker composition, tenant authorization, provider reconciliation, or private asset publication. The migration remains source-controlled and has not been applied to the real Neon branch.

## Neon-backed provider worker composition

The next integration layer is source-controlled in `server/neon-cloud-video-worker.mjs`.

- `createNeonVideoWorkerContracts()` maps the existing object-shaped worker API onto the Neon queue, submission ledger and financial finalizer.
- Successful jobs pass the provider task receipt, measured actual spend and measured customer credits to the lease-fenced `finish_video_generation_job_v1` transaction.
- The generation executor now carries measured `actualCredits` through to finalization; the worker persists this field with the output evidence.
- Failed jobs without verified no-charge evidence are quarantined into `blocked`; they are not automatically refunded. The generic worker now preserves this backend's structured `blocked` outcome instead of reporting a false terminal failure.
- Deferral and expired-lease recovery use the Neon queue's fenced RPCs.
- `createNeonCloudVideoWorker()` requires explicit staging and remote-execution flags, exact provider/model adapters, and an application-supplied owner/project authorization callback. Every prepare, submit, poll, cost-reconciliation and private-publication operation is gated by that callback.
- Added focused tests and included them in `npm run verify:neon-postgres`.

This composes the worker contracts but does not yet switch the application's live enqueue route or hosted worker process to Neon. A Neon enqueue API that atomically creates the job and its financial reservation, plus an application identity/authorization implementation and storage adapter, are still required. The new worker factory has not yet been verified by CI on the latest commit and has not been connected to Render or the real Neon branch.

## Required acceptance before connecting Render staging

- [ ] Confirm the Neon project is dedicated to staging and its region/Free entitlement.
- [ ] Confirm the `staging-base` branch is empty or contains only synthetic test fixtures.
- [ ] Create the isolated child branch through the manual workflow after separate operator confirmation.
- [ ] Establish a migration baseline for the Executive Visuals schema; do not replay Supabase migration history blindly.
- [ ] Port and test queue claim/renew/recover/finish functions and submission/budget/settlement functions.
- [ ] Verify transactionality, idempotency, row locking, lease fencing, RLS and tenant isolation against real Neon PostgreSQL.
- [x] Implement and unit-test a dedicated private Neon Object Storage adapter, signed downloads, streamed uploads, deletion and object integrity verification.\n- [ ] Provision the private bucket and issue branch-scoped storage credentials after separate approval.\n- [ ] Run an authenticated integration test against the actual Neon staging branch.\n- [ ] Add multipart/resumable upload orchestration for media exceeding the current 250 MiB application limit.
- [ ] Verify backup/restore and object cleanup/reconciliation.
- [ ] Only then prepare a separate Render staging environment-variable change for review and approval.

No production database, shared Supabase project, production Render service, customer data, or paid provider configuration is part of this plan.


## Neon PostgreSQL worker foundation — repository implementation

The next isolated implementation milestone adds a PostgreSQL-backed queue without changing the running Supabase queue:

- `server/neon-postgres-pool.mjs` validates a pooled Neon URL (requires `-pooler`) for application traffic and a separate direct URL for migrations. It uses a small, bounded pool (default maximum 3), TLS certificate verification, and no connection-string logging.
- `server/neon-postgres-queue.mjs` implements the worker queue contract: atomic claim, lease renewal, lease assertion, cancellation lookup, expired-lease recovery, terminal finish, and a read-only readiness check.\n- `server/neon-postgres-video-submissions.mjs` implements the fenced provider-submission ledger: prepare, begin, record task ID, mark ambiguous submission, reconcile with evidence, terminal finish and lookup. All values are parameterized.
- `database/neon/migrations/0001_worker_queue.sql` defines an isolated queue schema and functions.\n- `database/neon/migrations/0002_video_submission_ledger.sql` adds the provider submission ledger and locks the job row while checking the current worker fencing token. Claims use `FOR UPDATE SKIP LOCKED`; each claim receives a fresh database-generated UUID fencing token; renew/finish require the current unexpired token; recovery clears the token before a retry.
- `server/tests/neon-postgres-queue.test.mjs` verifies URL safety, pool bounds/TLS, parameterized calls, fencing checks, cancellation lookup, recovery, finish, readiness, and migration invariants.\n- `server/tests/neon-postgres-video-submissions.test.mjs` verifies provider submission idempotency contracts, fencing tokens, ambiguity reconciliation evidence and metadata bounds.
- `npm run verify:neon-postgres` is included in product verification batch 01.

### Important limitations — not yet a complete Neon worker cutover

This is a **queue + provider-submission foundation**, not a claim that the complete video-generation backend is already Neon-compatible. The existing worker also depends on budget approvals, customer-credit reservations/settlement, asset publication, and user/project identity. Those contracts must be ported and verified as separate transactional migrations before a Neon queue can safely run real video work.

The migration is source code only and has **not** been executed. The pool factory dynamically loads the Node `pg` package; that runtime dependency and lockfile update must be completed before enabling the Neon backend. No `NEON_DATABASE_URL` is configured by this PR. The Supabase queue remains the active path.

### Connection policy

Use the pooled `NEON_DATABASE_URL` (`-pooler` hostname) for application queries. Use a separate direct `NEON_DATABASE_DIRECT_URL` only for migration tooling. Do not run schema migrations over PgBouncer transaction pooling. The pool is deliberately capped at 3 connections per process to avoid exhausting a small Free compute. See Neon's [pooling guidance](https://neon.com/docs/connect/connection-pooling) and [serverless connection guidance](https://neon.com/docs/guides/serverless-connection-pooling).

### Queue admission and recovery lifecycle

`database/neon/migrations/0004_queue_admission_and_recovery.sql` adds Neon-native queue admission and fenced recovery operations:

- `enqueue_job_v1` creates durable jobs and the initial event atomically; owner-scoped idempotency keys serialize concurrent submissions and reject payload/project/type mismatches rather than silently reusing a job.
- `defer_job_v1` releases only the currently valid worker lease and schedules bounded retry availability.
- `quarantine_job_v1` moves only the currently leased job to the non-runnable `blocked` state, records structured error evidence and appends an event.
- All three SECURITY DEFINER functions pin `search_path` and revoke default PUBLIC execution.
- `createNeonPostgresQueue` exposes parameterized `enqueue`, `defer` and `quarantine` methods with bounded input validation and strict result checks.
- The disposable PostgreSQL CI workflow applies migration 0004 and runs `scripts/verify-neon-queue-postgres.sql` to exercise duplicate admission, idempotency conflict, deferral, lease release, quarantine and event history.

### Worker compatibility gap discovered during orchestration review

The existing provider-aware worker is not a drop-in consumer of the Neon adapters yet:

- Its queue contract expects `claim/renew/assertLease` plus an enqueue facade with object-shaped `finish/defer/quarantine/recoverExpiredVideo` calls. The Neon queue now has the underlying queue primitives, but the facade and recovery/reconciliation semantics are not wired.
- Its provider executor calls the customer-credit `settleJob` contract after provider cost reconciliation and before private output ingestion.
- The current Neon financial finalizer combines customer-credit settlement, provider-budget settlement and terminal job update in one transaction. It expects both reservations to remain `reserved`, so calling it after a separate pre-ingestion credit settlement would conflict.
- A safe Neon worker therefore needs a dedicated idempotent customer-credit settlement RPC and a finalizer that accepts a previously settled credit reservation while settling the provider budget and job exactly once. Failure paths must continue to require verified no-charge evidence.
- The worker composition also requires an owner/project-scoped asset repository and authoritative provider-cost evidence; do not replace those with an unverified owner UUID or client-supplied estimate.

This incompatibility is intentional release-blocking evidence, not a reason to bypass the accounting or ingestion stages. The next adapter milestone must add real PostgreSQL integration tests for success, pre-ingestion credit settlement, output-ingestion failure, ambiguous provider submission, and exactly-once terminal finalization before the existing worker can be composed against Neon.

These are queue primitives, not yet a production worker cutover. The live video worker still needs its complete orchestration adapted to call these Neon operations together with verified identity, provider submission reconciliation, atomic financial reservations/finalization and asset publication. Do not enable remote paid generation on this path until that end-to-end contract is implemented and tested.

### Opt-in Neon staging runtime composition

`server/neon-staging-runtime.mjs` now composes the existing PostgreSQL queue, provider-submission ledger and financial controls behind an explicit staging-only factory.

- Requires `NEON_STAGING_RUNTIME_ENABLED=true` and the exact branch label `NEON_STAGING_BRANCH_NAME=executive-visuals-staging`.
- Accepts an injected pool for deterministic tests; otherwise creates the bounded, TLS-verifying PostgreSQL pool from `NEON_DATABASE_URL`.
- Constructs queue, submission and financial adapters without making network calls during composition.
- Exposes a read-only readiness probe across queue schema, financial schema and optional explicitly supplied private object storage.
- Closes the shared pool exactly once and rejects readiness checks after shutdown.
- Does not change the existing Supabase worker, register a production route, apply migrations, create buckets or enable a deployed worker.
- `server/tests/neon-staging-runtime.test.mjs` covers opt-in gating, no-I/O construction, readiness aggregation, optional storage failure and idempotent shutdown. It is included in `npm run verify:neon-postgres`.

**Dispatch safety gate:** database/financial/approval schema readiness alone is not application dispatch readiness. `applicationDispatchReady` now remains false unless a provider worker is composed and private storage passes its live readiness probe. This prevents the authenticated approval route from accepting work that no worker can execute. The API bootstrap intentionally fails closed if Neon application dispatch is enabled without those dependencies.

The runtime now optionally composes the provider-aware Neon video worker and a single-flight long-lived process controller. It remains **explicit-start only**: construction never starts polling, and `startVideoWorker()` first requires application/financial readiness plus ready private storage. The controller runs expired-lease recovery, polls asynchronously, backs off after failures, prevents overlapping cycles, and drains in-flight work during shutdown. The worker still requires injected provider adapters and an owner/project authorization callback; this does not claim a live provider execution against the connected Neon account.

Provider task polling is rate-limited by the adapter contract: adapters default to a 5-second minimum, may declare a longer interval (up to 15 minutes), and provider retry hints can only lengthen that delay. Transient status-read failures use the same minimum. This prevents worker retry configuration from accidentally polling a provider more frequently than its documented cadence.

Worker readiness diagnostics now also report the exact registered provider/model adapters, cycle/claim/finish/recovery counters, last successful cycle and recovery timestamps, current failure count, and the last sanitized error code. These counters are process-local operational telemetry, not durable business records; queue and financial ledgers remain the source of truth.

### Real PostgreSQL worker concurrency and fencing verification

The disposable PostgreSQL CI workflow now opens independent pooled-driver sessions and verifies that concurrent workers claim distinct queued jobs. It also expires and recovers a lease, confirms that a reclaimed job receives a new fencing token, rejects stale defer/quarantine callbacks, accepts the current lease callback, and enforces the configured retry ceiling. The script is CI-only and uses a generated owner UUID against the throwaway PostgreSQL service; it does not connect to the user's Neon branch or production database.

### Neon video worker lifecycle — repository implementation

- `server/neon-cloud-video-worker.mjs` adapts Neon queue, submission and financial contracts to the existing provider-aware executor. Provider operations require an injected owner/project authorization callback.
- `server/cloud-video-worker-process.mjs` provides a single-flight polling loop, expired-lease recovery, bounded error backoff, sanitized lifecycle events and graceful drain.
- `createNeonStagingRuntime({ workerAdapters, workerAuthorizeJob, workerId, includeStorage: true })` composes the worker only when all inputs and private storage are explicitly supplied.
- The runtime exposes `startVideoWorker()` and `stopVideoWorker()`; it never starts the worker automatically. Start checks the approval/financial/database readiness and private storage readiness first. Runtime shutdown drains the worker before closing the PostgreSQL pool.
- `server/tests/cloud-video-worker-process.test.mjs` covers recovery ordering, duplicate-start prevention, graceful shutdown, error backoff and bounded settings. `server/tests/neon-staging-runtime.test.mjs` covers fail-closed worker composition and the private-storage start gate. These tests run through `npm run verify:neon-postgres`.

This is a tested process/lifecycle composition, not proof of successful remote generation or asset publication. No worker was started against the connected Neon project.

### Remaining gates

- [x] Add the `pg` runtime dependency and lockfile entry.
- [x] Port the provider submission ledger and evidence-backed provider-task reconciliation, retaining lease-fencing wrappers.
- [ ] Port enqueue + approval/budget + customer-credit reserve/settle transactions as atomic functions.
- [ ] Port asset publication metadata and cleanup outbox, preserving private storage path lineage.
- [ ] Define staging identity strategy; do not assume Supabase `auth.users` exists in Neon.
- [ ] Add database-owner and least-privilege worker roles with explicit grants; no browser credentials.
- [ ] Run migration on the isolated Neon staging branch only after separate approval.
- [ ] Add real integration/concurrency/restart tests against Neon.
- [x] Add an explicit-start worker lifecycle composition; actual staging start remains blocked until all preceding gates pass.

No branch, database, schema, credential, bucket, Render setting, or production resource was changed by this repository implementation.


## Neon financial controls — migration 0003

The isolated PostgreSQL foundation now includes `database/neon/migrations/0003_video_financial_controls.sql` and `server/neon-postgres-video-financials.mjs`.

### What it implements

- A server-owned, append-only customer credit ledger and reservation records, with account suspension support.
- Provider/model/project-scoped spend policies: total spend ceiling, per-job ceiling, rolling 24-hour request ceiling, currency and enable/disable state.
- Short-lived, one-use budget approvals bound to the exact owner, project, provider, model and SHA-256 request hash.
- Atomic reservation of provider budget and customer credits in one PostgreSQL transaction. The function locks the job, approval, customer account and budget policy; validates the exact request; checks available credits, policy headroom and request-rate limits; then consumes the approval.
- Provider-evidence-backed settlement or release. Successful/partial completion requires measured actual amount, measured customer-credit units, provider task receipt/invoice/usage evidence and a matching provider/model/task/reference in the output. Failed/cancelled jobs with reservations are refunded only with explicit verified-no-submission or verified-no-charge-cancellation evidence; ambiguous provider charges remain quarantined.
- A single lease-fenced `finish_video_generation_job_v1` function that finalizes financial reservations, writes the immutable provider-cost record, updates the job terminal state and emits the job event in the same database transaction.
- Idempotent reservation replay even after the one-use approval has been consumed. Replays must match the original reservation owner, approval, budget and credit quantities.
- A read-only financial schema readiness function and adapter tests.
- A new GitHub Actions workflow starts a disposable PostgreSQL 17 service, applies migrations 0001–0008, and exercises real SQL reservation replay, success settlement, provider cost ledger insertion, no-charge evidence rejection, failure release, atomic video admission and approval-bridge schema. This CI database is ephemeral and is not the connected Neon project.

### Important safeguards and limitations

- Neon has no assumed Supabase `auth.users` table. Owner IDs are opaque UUIDs supplied only after the application's server-side identity verification; no browser database credential is supported.
- All financial functions are revoked from PostgreSQL `PUBLIC`. The staging plan must create/review a least-privilege login role and grant only the required RPC execution privileges. Do not use the Neon project owner role as the application role.
- Customer-credit grants and budget policy/approval issuance are privileged server-side operations; this migration does not provide browser-facing routes or self-service admin UI.
- The financial adapter is a database boundary, not yet wired into the existing Supabase cloud-worker composition. The Neon worker cutover still requires the complete auth/session strategy, provider gateway, private asset publication, approval UX and a staged integration test.
- Successful provider work is deliberately blocked without a budget reservation, credit reservation and matching provider cost evidence. Actual charges greater than the reserved cap are quarantined for review rather than silently overdrawn.
- The SQL remains source-controlled only. It has not been executed against Neon.

### Required grants before any staging worker can connect

After separately approving the isolated branch and creating a dedicated non-owner login role, review and grant only:
- `EXECUTE` on `configure_video_budget_policy_v1`, `issue_video_budget_approval_v1`, `reserve_video_generation_financials_v1`, `finish_video_generation_job_v1`, `get_video_financial_readiness_v1` to the server worker/service role as appropriate.
- `EXECUTE` on `grant_generation_credits_v1` only to the billing administration service identity, never the ordinary worker or browser role.
- The worker queue and submission RPCs only to the dedicated worker identity.

No table grants to browser roles are needed. Recheck function ownership, SECURITY DEFINER search paths and role membership during the migration review.

### Neon pooling compatibility

The financial functions use transaction-scoped row locks and `pg_advisory_xact_lock`, not session-scoped advisory locks or session `SET search_path`. Queries fully qualify schema objects. This is intentional for Neon's PgBouncer transaction pooling. Application traffic must use the pooled `-pooler` endpoint; migrations and administrative work use the direct endpoint. See the official [Neon connection-pooling guide](https://neon.com/docs/connect/connection-pooling) and [PostgreSQL explicit-locking guide](https://www.postgresql.org/docs/16/explicit-locking.html).

### Remaining release gates

- [ ] Install and lock the `pg` runtime dependency after reviewing the existing lockfile.
- [x] Add the Neon database pool, queue, submission ledger, financial adapter, provider worker composition and atomic video enqueue adapter to a separate, opt-in staging runtime; keep Supabase default unchanged.
- [ ] Port the existing budget quote/preflight and approval API into the Neon identity model.
- [ ] Add authenticated owner/project authorization before issuing approvals or grants.
- [ ] Integrate real provider cost resolvers and map cost evidence to the financial finalization contract.
- [ ] Add live Neon tests for concurrent reservations, approval replay, insufficient balance, spend caps, worker lease loss, process restart and exactly-once settlement.
- [ ] Review and apply migrations only on the separately approved isolated Neon staging branch.


## Safe provider submission retry — migration 0008

Migration `0008_retryable_submission_recovery.sql` adds a lease-fenced transition from `submitting` back to `prepared` for an explicit provider response that the provider documents as safe to retry. The transition requires the active job ID, worker ID and per-attempt lease token, and only applies when no provider task ID has been recorded.

The shared executor enables this path only when all of the following are true:
- The adapter marks the error `retryable: true`.
- The error code is in the explicit allowlist for documented Runway Dev responses (`RUNWAY_RATE_LIMITED`, `RUNWAY_SERVER_ERROR`).
- The Neon ledger exposes the migration-0008 retry RPC and confirms the state transition.

After the ledger reset, the worker defers the queue job using a bounded retry delay. If queue deferral fails, the existing lease-expiry recovery can safely reclaim the job because the ledger is already back in `prepared`. If the ledger transition cannot be confirmed, the executor retains the previous fail-closed unknown/reconciliation behavior.

Network timeouts, malformed success responses, missing task IDs, HTTP 500 and undocumented 5xx responses are not eligible for this path. They remain quarantined because task creation may have occurred.

The Neon PostgreSQL CI workflow applies migration 0008 and verifies the transition, lease fencing, and one-shot state change against disposable PostgreSQL. No connected Neon branch is migrated by CI.


## Private source media compatibility

The Neon storage path is now recognized by both the Runway source-asset resolver and the Luma private-file resolver. Each resolver validates the signed URL against the exact configured Neon endpoint origin and the configured path-style bucket prefix before fetching. A signed URL on another host, another bucket, or a non-HTTPS origin is rejected before network access.

- Runway reads owner/project-scoped source images, videos and audio through the existing asset metadata/authorization repository and the Neon private storage adapter.
- Luma verifies the stored SHA-256 and byte size before transferring the selected private asset to the Luma Files API; durable provider-file recovery remains in place.
- The provider-aware Supabase worker composition now passes the Neon endpoint/bucket settings into those source resolvers when Neon storage is explicitly selected.
- This is a storage/source compatibility improvement, not proof that the Neon PostgreSQL worker is wired into the live application process. The separate application-side Neon worker adapter registry and lifecycle integration still require completion and end-to-end staging verification.


## Application dispatch and dedicated worker process

The API and background worker are separate processes:

- The web application creates the Neon approval/queue runtime only when `NEON_STAGING_APPLICATION_DISPATCH_ENABLED=true`. It requires the isolated branch, server-owned USD credit policy, approval/financial migrations and a ready private storage bucket. The application process can durably enqueue approved shots without embedding a long-running provider worker.
- The dedicated background process is `server/neon-staging-worker-process.mjs`, started with `npm run start:neon-staging-worker`. It requires `NEON_STAGING_WORKER_PROCESS_ENABLED=true`, `NEON_STAGING_RUNTIME_ENABLED=true`, `NEON_STAGING_BRANCH_NAME=executive-visuals-staging`, all worker/gateway/remote gates, private Neon storage credentials, Supabase server-side asset metadata credentials, and a configured FAL model plus billing credential.
- The first registry is deliberately narrow: one exact FAL model selected by `FAL_VIDEO_MODEL`. It uses FAL's task-level billing resolver, the existing private-output ingestion pipeline (DNS pinning, host allowlist, FFprobe validation, idempotent asset registration), Neon private object storage, and Supabase project/asset authorization. Other providers are not silently enabled.
- Worker readiness is independent of application-dispatch readiness. The API can queue jobs while a separately deployed staging worker is stopped; the worker can start without opening the web process's approval bridge. Both require the Neon queue, financial ledger and private storage readiness checks.
- The process handles SIGINT/SIGTERM with graceful worker drain and closes the Neon pool. It does not provision resources, apply migrations, create buckets, or modify Render services.

Suggested future Render background-worker start command: `npm run start:neon-staging-worker`. Do not create a new Render service or change production configuration as part of this repository-only implementation. Configure and verify a separate staging worker service only after the Neon branch, bucket, role-scoped credentials and cost controls have been reviewed and explicitly approved.


## Safe queued-job cancellation — migration 0009

Migration `0009_safe_queued_video_cancellation.sql` adds an owner-scoped, atomic cancellation boundary for Neon `video.generate` jobs. It is deliberately narrower than provider cancellation:

- The job row is locked and must still be `queued`; this serializes cancellation against worker claim.
- Any provider-submission ledger row (`prepared`, `submitting`, `submitted` or `unknown`) blocks cancellation. A missing provider task ID is not treated as proof that no charge occurred.
- Both customer-credit and provider-budget reservations must still be active and match the job's provider.
- The database creates its own `verified_no_submission` evidence and calls the existing financial finalizer in the same transaction that marks the job cancelled and appends its event.
- Replays return the original cancellation result only when the immutable credit-reservation evidence matches this cancellation path.
- Processing, submitted, ambiguous and terminal jobs are not refunded by this operation. They require provider-specific cancellation or reconciliation evidence.

The authenticated application dispatch verifies job ownership and project write access before calling the queue RPC. Studio exposes cancellation only for Neon jobs still reported as queued. The existing cloud cancellation route is unchanged.

Verification:
- `server/tests/neon-queued-cancellation.test.mjs`
- `server/tests/neon-staging-application-dispatch.test.mjs`
- `scripts/verify-neon-queued-cancellation-postgres.sql` against disposable PostgreSQL after migrations 0001–0009.

This migration is source-controlled only. It has not been applied to the connected Neon branch or any deployed database. Hosted cancellation remains unavailable until the isolated staging schema is reviewed and migrated.


## Runway Model Router and actual customer-credit settlement

The Neon provider registry can optionally register the existing Runway Model Router adapter alongside FAL. The router is a single approved billing identity (`runway:model-router`) that can select supported Runway models, including Seedance and Kling families, according to the account's Runway router configuration.

Required worker-only environment:
- `RUNWAY_MODEL_ROUTER_ENABLED=true`
- `RUNWAY_VIDEO_ALLOW_REMOTE=true`
- `RUNWAY_VIDEO_ROUTER_CONFIG` — exact Runway router configuration ID
- `RUNWAY_API_KEY` (or `RUNWAYML_API_SECRET`)
- `RUNWAY_OUTPUT_HOSTS` — comma-separated, explicitly reviewed HTTPS output-host allowlist

These are additional to the existing Neon staging, private-storage, Supabase metadata authorization, worker, and remote execution gates. The router is not registered unless its explicit opt-in is true and all required settings are present. No provider credentials or flags are added by this source change.

Runway task-cost settlement uses the completed task's `cost.credits` receipt, converts provider credits to USD at the documented Runway API credit rate, and preserves the actual routed model in durable submission metadata and the cost-evidence reference. The realized charge may exceed the dry-run estimate only when it remains within the immutable user-approved USD ceiling; an over-ceiling charge is held for reconciliation. The approved budget key remains `model-router`, matching the immutable reservation identity.

Customer credits are a separate platform currency. The same deterministic server-side `NEON_CUSTOMER_CREDITS_PER_USD` conversion is now shared by the approval API and the dedicated worker process. At completion, the worker converts the verified actual USD charge into customer credits; it never trusts provider-supplied customer-credit quantities. If the quote policy is absent, asynchronous, invalid, or outside bounds, settlement fails closed and the job remains held for reconciliation.

The Model Router output host allowlist is mandatory; the code does not assume that every Runway CDN hostname is trusted. The private ingestor still performs URL/host validation, bounded download, FFprobe validation and private Neon storage publication.

Verification:
- `server/tests/neon-customer-credit-policy.test.mjs`
- `server/tests/neon-cloud-video-worker.test.mjs`
- `server/tests/neon-staging-provider-adapters.test.mjs`
- `server/tests/runway-model-router-video-adapter.test.mjs`

This is opt-in source code only. It does not enable Runway execution, provision a Runway configuration, change credentials, or start a paid generation.


## Governed Workflow Canvas video-node bridge (staging-only)

The isolated Neon execution lane can now serve the existing Workflow Canvas `video.generate` approval lifecycle without introducing another queue or ledger.

### Execution boundary

- The existing Cloud Timeline API remains the authenticated project/asset boundary and the source of the non-billable quote record in `executive_visuals.video_workflow_quotes`.
- On approval, the API re-reads the stored quote and verifies its owner, project, request ID/hash, provider, model, operation, currency, amount and state. The browser cannot provide a provider task ID or override the stored quote.
- When the explicit Neon workflow release gates are enabled, only the registered `runway/model-router` workflow contract is dispatched to the existing Neon approval repository. Unsupported direct-model and Luma requests fail closed; they are not silently routed to another provider or queue.
- The quote ID becomes the immutable Neon approval ID. The request hash and full normalized input are preserved in the approval snapshot. One workflow node creates exactly one durable `video.generate` job.
- The existing Neon approval, job, provider-submission, budget-reservation, customer-credit-reservation and settlement tables/functions are reused. No parallel queue, approval ledger or billing system is introduced.
- The user's approved USD ceiling is persisted per shot. Provider budget reservation and customer-credit reservation use that ceiling, not merely the lower estimate. The worker settles the realized provider cost above estimate when it remains inside that ceiling; above-ceiling costs are held for reconciliation. Existing multi-shot approvals without per-shot ceilings retain their estimate-as-ceiling behavior.
- The worker's scoped job-status read returns the original workflow request hash separately from the per-shot financial-ledger hash. The Workflow Canvas bridge verifies both the quote identity and the original request before importing output.
- Job polling, private output asset lookup and safe queued cancellation are routed to the same Neon job. Processing or ambiguous submissions are not falsely marked cancelled or refunded.

### Explicit activation gates

All settings below are server-side and default to disabled:
- `NEON_STAGING_RUNTIME_ENABLED=true`
- `NEON_STAGING_APPLICATION_DISPATCH_ENABLED=true`
- `NEON_STAGING_WORKFLOW_NODE_DISPATCH_ENABLED=true`
- `NEON_STAGING_WORKER_RELEASE_READY=true` — operator attestation only after the dedicated worker is live and lease/recovery smoke tests pass
- `NEON_STAGING_WORKER_PROCESS_ENABLED=true` on the separate worker service
- `CLOUD_TIMELINE_API_ENABLED=true` with verified Supabase authentication and the existing private project/asset authorization
- `CLOUD_MEDIA_STORAGE_PROVIDER=neon` and the existing server-only `NEON_STORAGE_*` credentials on the isolated staging runtime

The workflow-node bridge is not enabled by adding credentials alone. The dedicated worker must be healthy and the operator must deliberately set both workflow release gates. Keep the flags false until private storage, tenant isolation, worker lease recovery, and quote-to-settlement reconciliation have passed live staging acceptance.

### Accounting and replay behavior

The Supabase quote row is marked `consumed` after a successful Neon enqueue. The Neon approval ID and request hash make retries idempotent. If the quote expires after its first durable Neon approval registration, a retry may return that same job; a first-time approval of an expired quote is rejected. If the quote-state update fails after enqueue, retrying the same request still resolves to the same Neon job and cannot create a second provider submission.

### Verification added

- `server/tests/neon-postgres-video-approvals.test.mjs` — one-shot workflow snapshot, per-shot ceiling, server-derived customer-credit reservation and fail-closed model/expiry checks
- `server/tests/neon-staging-application-dispatch.test.mjs` — project-authorized workflow dispatch and audit
- `server/tests/cloud-timeline-api.test.mjs` — persisted quote revalidation, Neon dispatch, quote consumption, status and cancellation routing
- `server/tests/neon-postgres-queue.test.mjs` — owner-scoped job input receipt
- `server/tests/workflow-cloud-video-bridge.test.mjs` — original workflow request hash validation when the Neon ledger also stores a per-shot hash

This is code-only staging integration. It does not set any Render environment variable, start a worker, apply a database migration, provision storage, or submit a paid provider request.


## Batch 271 — tenant asset table read boundary

A live privilege audit on the isolated staging branch found that the API login and worker login both had direct SELECT access to `executive_visuals.workflow_assets`. The asset service does not require direct table reads: it uses the owner/project-scoped SECURITY DEFINER functions for get/list operations. The underlying table has no row-level security policies, so direct SELECT would bypass the application service's tenant filter.

Migration `0025_revoke_workflow_asset_direct_reads.sql` revokes direct SELECT from both runtime roles on `workflow_assets`, `workflow_runs`, `workflow_node_runs` and `workflow_cancellation_requests`, then asserts effective privileges are gone. The repository readiness probe now fails closed while either runtime role can directly read any of these internal workflow tables, preventing asset operations and cleanup from becoming ready until the migration is applied. The existing owner/project-scoped RPC path remains unchanged.

This migration is source-controlled only and has not been applied. It requires separate approval after exact-head CI passes. It does not alter the owner role, table rows, SECURITY DEFINER functions, or any production resource.


The separate `workflow_asset_upload_intents` table is handled by migration `0024_revoke_cleanup_worker_upload_intent_read.sql`; that migration remains unapplied as well.


## Batch 278 — trusted-schema CREATE privilege boundary

A fresh read-only audit of the live staging catalog confirmed the executive_visuals schema is usable by both runtime login roles but cannot be modified by either. Only executive_visuals_owner has schema CREATE; neither runtime login nor PUBLIC has CREATE. This is an important companion control to migration 0026: placing pg_temp last protects against temporary-object shadowing, while denying runtime schema CREATE prevents untrusted application and worker sessions from installing objects in the trusted schema itself.

The post-migration verifier scripts/verify-neon-staging-security-definer-paths.mjs now also requires:
- The owner role retains schema USAGE and CREATE.
- Both API and worker login roles retain schema USAGE.
- Neither runtime login role can CREATE objects in executive_visuals.
- PUBLIC cannot CREATE objects in the trusted schema.

Regression tests fail closed for every missing or excessive privilege. The existing PostgreSQL migration acceptance workflow already runs this verifier's test suite; no new production or staging workflow was enabled.

**Batch 278 live snapshot:** the staging database remains at migration 0023; 34 of 57 SECURITY DEFINER routines still need the migration-0026 path correction; nine protected-table direct SELECT grants and two default SELECT grants remain until migrations 0024–0025 are applied. The canonical storage bucket remains private and empty after prior acceptance cleanup. The read-only CORS inspection workflow has not been dispatched, so live CORS correctness remains unverified. No migrations, bucket policies, objects, credentials, worker services or production resources were changed.

**Render worker deployment audit — Batch 278:** Read-only inspection of the existing Render workspace found only the existing Executive Visuals web staging service and production web service; no dedicated background-worker service exists. The staging web service remains on branch feat/batch-178-179-staging-integration-2026-11-30, with auto-deploy disabled, Free plan, and last live deploy commit 240459efea2e78a006f6332402ba5d322d593dd1 from 30 November. Production remains on main and was not changed. The worker process implementation is present in source, but no worker service was created or started. A dedicated worker deployment still requires a separately reviewed infrastructure/cost plan and explicit approval.



## Batch 279 — runtime role privilege and membership verification

The SECURITY DEFINER post-migration verifier now checks the API and worker login roles themselves, not only their object grants. It requires both named runtime roles to exist as login-capable roles, rejects direct SUPERUSER, BYPASSRLS, CREATEDB and CREATEROLE attributes, and recursively inspects inherited PostgreSQL role memberships. Membership in the schema owner role or any role carrying one of those elevated attributes fails verification, including indirect membership chains.

These checks complement the Batch 278 schema CREATE boundary: runtime roles must have schema USAGE, must not have schema CREATE, must not inherit owner/admin capabilities, and PUBLIC must not have CREATE. Regression tests cover absent/non-login runtime roles, direct privilege escalation, inherited elevated membership, and the existing schema-grant invariants.

This is repository-side verifier and test work only. It does not alter live role memberships, database grants, migrations, credentials, storage, Render services, or production resources. Exact-head GitHub Actions checks are pending for commit 4efe653a8a46af44c09b133bd32e257a2636c32b.


### Batch 280 — PostgreSQL effective role-membership semantics

The runtime privilege gate now follows PostgreSQL 16+ per-membership `inherit_option` and `set_option` semantics instead of treating every catalog membership edge as automatically effective. The recursive walk carries two independent reachability flags: a path is privilege-inheriting only when every edge allows inheritance, and it is SET ROLE-reachable only when every edge allows role switching. The walk stops when neither capability remains. An effective path to the trusted schema owner or any elevated role fails closed.

This avoids both false negatives (an indirectly reachable elevated role) and false positives (a catalog membership that grants neither inherited privileges nor SET ROLE access). The PostgreSQL role-membership documentation explicitly distinguishes inherited privileges from the separate SET ROLE capability: https://www.postgresql.org/docs/18/role-membership.html and https://www.postgresql.org/docs/18/catalog-pg-auth-members.html.

The verifier remains read-only. No live role memberships or database grants were changed.


### Batch 281 — distinguish inherited object ownership from SET ROLE-only attributes

A review against PostgreSQL's role documentation identified an important distinction in the prior verifier: attributes such as SUPERUSER, CREATEDB, CREATEROLE and BYPASSRLS are not inherited as ordinary object privileges. They require the session to SET ROLE to the role carrying the attribute. The verifier now checks those elevated attributes only along a complete SET-enabled membership chain.

The trusted schema owner is checked separately: any effective inherited-privilege or SET ROLE path to `executive_visuals_owner` is rejected because that role owns trusted-schema objects. This prevents the verifier from incorrectly treating an INHERIT-only path to a role attribute as an elevation, while still rejecting effective access to the schema owner.

Regression coverage now separately exercises effective owner membership and SET ROLE access to elevated role attributes. References: PostgreSQL 18 role membership and role attributes documentation: https://www.postgresql.org/docs/18/role-membership.html and https://www.postgresql.org/docs/18/role-attributes.html.

The verifier remains read-only; no live grants, memberships, migrations, secrets, storage or deployments were changed.


### Batch 282 — delegated ADMIN OPTION privilege paths

The runtime-role verifier now also rejects effective SET ROLE paths to a membership that carries ADMIN OPTION over the trusted schema owner or any role with SUPERUSER, BYPASSRLS, CREATEDB or CREATEROLE. ADMIN OPTION permits a member to grant or revoke membership in the target role; it is distinct from ordinary INHERIT and SET access and must not be overlooked when reviewing runtime database identities.

The check starts from each API/worker login and follows only membership chains that permit SET ROLE to the member role holding ADMIN OPTION. It then checks the target role being administered. The verifier does not flag unrelated administrative membership on ordinary, non-privileged roles.

A dedicated regression test covers this delegated-administration path. References: PostgreSQL 18 pg_auth_members catalog and GRANT role-membership documentation: https://www.postgresql.org/docs/18/catalog-pg-auth-members.html and https://www.postgresql.org/docs/18/sql-grant.html.

This is a read-only verification enhancement; it does not mutate role memberships or grants.


### Batch 283 — bind trusted schema ownership to the dedicated SECURITY DEFINER owner

The trusted-schema verifier now requires the `executive_visuals` schema itself to be owned by `executive_visuals_owner`. Checking only that the dedicated owner has USAGE and CREATE would not prove that the schema's ownership authority and the SECURITY DEFINER routine ownership are aligned. The verifier now checks the schema catalog owner identity directly and fails closed if another role owns the trusted schema. Regression coverage includes an unexpected schema-owner result. This is a read-only check; it does not change live schema ownership or grants.


### Batch 284 — account for PostgreSQL ADMIN OPTION membership reachability

A deeper review of PostgreSQL's own role-membership implementation found that ADMIN OPTION checks are not limited to SET ROLE paths. PostgreSQL's `is_admin_of_role` traverses membership relationships unconditionally, while `has_admin_privs_of_role` traverses inheritable memberships. The previous verifier only followed SET-enabled paths for ADMIN OPTION, which could miss an API/worker login that reaches an intermediate role through an INHERIT-only or otherwise non-SET membership path.

The verifier now tracks ADMIN OPTION reachability independently from INHERIT and SET ROLE reachability and checks every direct or indirect membership path to a role carrying ADMIN OPTION over the trusted schema owner or an elevated role. Existing independent checks for ordinary inherited privileges and SET ROLE access remain unchanged. The regression contract asserts that the ADMIN OPTION check uses the separate reachability path. References: PostgreSQL 18 role membership and the PostgreSQL ACL implementation's `is_admin_of_role` / `has_admin_privs_of_role` logic: https://www.postgresql.org/docs/18/role-membership.html and https://coverage.postgresql.org/src/backend/utils/adt/acl.c.gcov.html.

This remains a read-only verifier/test/documentation change; no live grants or memberships were modified.
