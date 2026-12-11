# Public release gates

**Current decision: NOT APPROVED for public users.**
**Last reviewed:** 11 December 2026.
**Repository main observed:** `5ba4335e6f6554e2da11716d3ecd08deee3e7511` during the 11 December review. Current Render deployment was not re-queried in this implementation batch; the prior infrastructure review recorded production live on that commit and staging on a separate older manually controlled branch.

## Current verified checkpoint — 11 December 2026

### New exact-head CI evidence (source branches only)

- [PR #1503 / Batch 240](https://github.com/Chrishem2003/EXECUTIVE-VISUALS/pull/1503): all seven inspected workflows passed. Queue exclusion isolates legacy SQLite workflow jobs from the Neon execution queue.
- [PR #1518 / Batch 249](https://github.com/Chrishem2003/EXECUTIVE-VISUALS/pull/1518): all five inspected workflows passed. It repeats the job-type exclusion predicate inside lease claim and expired-lease recovery UPDATE statements, closing the selection-to-write race. It is stacked on #1503.
- [PR #1519 / Batch 250](https://github.com/Chrishem2003/EXECUTIVE-VISUALS/pull/1519): all eight inspected workflows passed. It adds a staging-only private storage round-trip acceptance harness with explicit manual write confirmation and canonical bucket/endpoint/region guards. The manual acceptance workflow has **not** been dispatched; no staging object write/read/delete is claimed.
- **Batch 252 / PR #1519:** the exact endpoint allowlist now anchors the isolated Neon branch ID, cluster label, region and `aws.neon.tech` domain, rejecting attacker-suffix hosts, URL credentials and custom ports. This hardening is included in the passing exact-head checks; live storage acceptance is still outstanding.
- **Series Producer OTIO chain — PRs #1421 and #1492–#1496:** durable approval, authoritative plan rebuild, atomic conform revision persistence and history read-back UI are implemented across stacked, unmerged branches. [PR #1520 / Batches 544–545](https://github.com/Chrishem2003/EXECUTIVE-VISUALS/pull/1520) extracts deterministic canonical JSON and SHA-256 snapshot verification into a reusable helper, verifies saved bytes before display/export, and adds unit tests for ordering, malformed structures and digest integrity. The latest exact-head CI is rerunning after correction of a stale UI contract assertion. No staging acceptance is claimed.
- [PRs #1508, #1509, #1512 and #1516](https://github.com/Chrishem2003/EXECUTIVE-VISUALS): final inspected heads passed their required Quality, Billing and Financial Intelligence workflows. They remain stacked and unmerged; cancelled/superseded runs are not counted as failures or passes for the final head.
- [PR #1505 / Batch 242](https://github.com/Chrishem2003/EXECUTIVE-VISUALS/pull/1505): read-only migration-ledger/source verification checks passed. It does not apply migrations and remains stacked on provider-authorization work.

A successful exact-head CI run means the checked source/test workflow passed. It does not mean the PR was merged, deployed, live-staging accepted, or production accepted. Cloudflare build/verification workflow jobs may complete successfully while the actual production deployment step is skipped; this is not production deployment evidence.

### Mainline workflow cutover is still incomplete

The active main API workflow executor continues to use SQLite-backed workflow state and related asset/usage paths. The isolated Neon worker and queue branches do not yet replace that API source of truth. See [issue #953](https://github.com/Chrishem2003/EXECUTIVE-VISUALS/issues/953).

### Aleph 2.0 runtime composition is still fail-closed

[PR #1457](https://github.com/Chrishem2003/EXECUTIVE-VISUALS/pull/1457) remains draft and non-mergeable. The worker requires a real `provider.transformationDependencies` bundle; do not bypass that gate with fixtures or partial callbacks. The required composition must reuse the validated provider registry, Neon private object storage, workflow asset repository, transformation repository, quote/approval/reservation flow and immutable financial ledgers. Issues [#994](https://github.com/Chrishem2003/EXECUTIVE-VISUALS/issues/994) and [#953](https://github.com/Chrishem2003/EXECUTIVE-VISUALS/issues/953) remain open.

### Neon migrations and live acceptance

The read-only 11 December ledger review recorded migrations 0001–0013 as applied on the isolated staging branch. Transformation migrations 0019–0021 remain unapplied. Do not replay applied migrations or treat source-controlled migration files as applied. Any future staging migration requires reviewed source/blob alignment and separate explicit approval.

The private storage acceptance harness is implemented and CI-verified, but its manual workflow has not run. Live upload/read-back/checksum/cleanup and tenant-isolation acceptance remain outstanding. No provider transformation run, private storage write, customer-credit mutation or live billing acceptance is claimed.

### Productization and public launch

[Issue #1196](https://github.com/Chrishem2003/EXECUTIVE-VISUALS/issues/1196) remains open. Public readiness requires a complete customer brief-to-delivery journey, durable workflow execution, private storage and tenant isolation, exact provider-cost/credit reconciliation, Paddle/Pesapal sandbox and webhook acceptance, backup/restore evidence and operational alerts. Keep paid generation, public uploads and live checkout fail-closed.

### Safety boundary

- Preserve the existing production + one canonical staging service architecture.
- No production deployment, hosted migration, staging restart, paid provider call, new paid infrastructure, live checkout, destructive cleanup or production data change was performed as part of this checkpoint.
- No secret was requested, copied or changed.
- Historical SQLite records are not considered recoverable without an independently verified WAL-consistent backup or host-support recovery path.

---


**Current decision: NOT APPROVED for public users.**  
**Last reviewed:** 17 November 2026.  
**Current main:** `563e2d0fe8642449ac4dc222cff666da8f5a4ab7` (bounded-memory incremental SHA-256 for resumable B2 uploads).  
**Current production deployment:** `563e2d0fe8642449ac4dc222cff666da8f5a4ab7` (Render deployment `dep-dbua35fb9u1s73a9rmqg` is live; B2/GCS flags remain off).

## Mainline checkpoint — 17 November 2026

- Main now includes the browser-to-B2 resumable multipart upload path: authenticated begin/status/part-URL/receipt/complete/abort routes, durable owner/project-scoped session and part receipts, idempotent initiation, provider List Parts reconciliation, independent completed-object verification, quota checks, and cleanup if Asset Library publication fails.
- The browser client stores only a local resume pointer/idempotency key and can resume recorded parts after refresh. Provider upload IDs and object paths remain server-side; short-lived signed part URLs are bearer capabilities and must not be logged or persisted.
- PR #685 adds audited incremental SHA-256 (`@noble/hashes@2.4.0`) for the source file and multipart parts. Hashing reads at most 8 MiB per slice by default, instead of copying an entire large media file into one ArrayBuffer. The new checksum suite covers standard vectors, binary data, partial chunks and cancellation; all 30 exact-head PR checks passed before merge.
- New migration `20261117160000_b2_multipart_upload_sessions.sql` is present in the repository but has **not** been applied to a connected Supabase project. `B2_MULTIPART_UPLOAD_API_ENABLED=false` remains the default. Activation additionally requires `CLOUD_MEDIA_STORAGE_PROVIDER=b2`, verified Supabase auth, a private B2 bucket and exact-origin S3 CORS exposing ETag, plus isolated end-to-end acceptance.
- PR #685 passed 30/30 exact-head checks. On merge commit `563e2d0`, the latest mainline CI snapshot showed 17 successful, 3 in progress, 7 queued, one skipped, and one failure: Supabase Preview (`Remote migration versions not found in local migrations directory.`). The Cloudflare production workflow built and verified the app, but its Worker/static-asset deploy step was skipped because `CLOUDFLARE_API_TOKEN` is not configured; no Cloudflare production Worker change was made.
- Read-only migration comparison against the connected `Chrishem Platform Staging` database found 96 remote migration records: only 4 versions exactly match local migration filenames; 81 additional records have names that match local migrations but different version timestamps; 11 remote migration names do not exist in this repository. The remote-only names include shared-AI and NEMA migrations, `executive_visuals_core_staging`, and three API-schema exposure/locking migrations. This confirms that the connected staging database has a separate/shared migration history and is not an isolated Executive Visuals production database.
- Do not run `migration repair`, `db reset --linked`, delete/rename migration files, or apply/replay migrations to force this integration green. Those operations would rewrite or destroy history/data in a shared project. No Supabase schema, migration ledger, storage, or data was changed during this investigation. The safe resolution requires an explicitly approved isolated Executive Visuals database target and a reviewed migration-baseline plan; the existing two Supabase Free projects are already allocated, so no new project or paid resource is being provisioned.
- Render production deployment `dep-dbua35fb9u1s73a9rmqg` and the separate `executive-visuals-cloud-staging` deployment `dep-dbua35fb9u1s73a9rmag` both completed successfully on `563e2d0`; both API processes started and Render marked both services live. Both services are Free preview/testing resources. This confirms deployment only, not durable storage or public release readiness.
- `google-auth-library@11.3.4` is already declared and locked on main. The GCS mirror remains inactive because real bucket/WIF/IAM setup, isolated migration application and real-cloud upload/read-back/ownership/revocation/recovery acceptance are outstanding.
- Remaining public-release blockers include dedicated isolated Executive Visuals identity/database, durable private media storage with backup/restore evidence, independently operated durable workers, verified provider credentials and spend limits, merchant sandbox/webhook acceptance, and operational monitoring.

## Historical checkpoint — 15 November 2026 (superseded)

- PR #602 remains merged in history and supplies `google-auth-library@11.3.3` for the fail-closed GCS Workload Identity Federation bootstrap.
- PR #606 is merged as commit `6ef500f78f9e820d29b782085e9294c549545932`. It adds an explicit, undoable caption-track preset action with clip/timing/metadata preservation; exact-head Quality checks passed (27/27 jobs), and Render deployment `dep-dbslg15bedkc73caub50` is live. This is an editor capability, not a change to storage, billing or provider execution.
- PR #604 is merged as commit `d4c4e1d75d3b8653ef90c58c1e09cc394bfff53f`. It rejects custom R2 bucket names until asset metadata, publication and cleanup support configurable buckets; tests cover canonical, empty and custom bucket values. It does not provision or activate R2.
- Exact-main Quality checks passed (24/24 jobs); Release Integration, Google Drive recovery, asset-publication PostgreSQL and cloud-video PostgreSQL checks passed. Render deployment `dep-dbsld3mq1p3s73euq2o0` is live on the current main commit. This does not certify durable customer storage.
- Current main contains the generic Runway Model Router quote and approval path, including immutable non-billable quote records and atomic owner-approved budget reservation/job enqueue. Historical PR #67 was closed as superseded because its separate approval ledger duplicates this newer workflow and its branch is substantially diverged.
- The Google Omni worker composition, owner/project-scoped interaction repository, private output ingestion, worker dependency checks and dedicated tests are already present on current main. The old draft PR #72 is based on a heavily diverged branch and must not be merged as a substitute for the current composition.
- The remaining production blockers are unchanged: isolated Executive Visuals identity/database, durable private media storage, live storage acceptance, independently operated durable workers, provider credentials and billing controls, subscription sandbox acceptance, and backup/restore evidence.
- The application entry bundle remains oversized (the last recorded build was 784.39 kB JavaScript). Treat code splitting as a separate performance milestone, not a release gate substitute.

## Latest verified deployment — 17 November 2026

- Render production service `EXECUTIVE-VISUALS` completed build and deploy for `563e2d0fe8642449ac4dc222cff666da8f5a4ab7`; deployment: `dep-dbua35fb9u1s73a9rmqg`.
- Production URL: https://executive-visuals.onrender.com
- The separate `executive-visuals-cloud-staging` service also completed deployment of the same commit; deployment: `dep-dbua35fb9u1s73a9rmag`.
- Both services are Free, Frankfurt preview/testing services. A successful deploy does not certify persistent storage, database isolation, or public-release readiness.
- The application runtime remains SQLite/local-disk based on the production service; Render Free storage is ephemeral.
- Both API processes started `node server/index.mjs`; startup logs show Node's experimental SQLite warning.
- The latest build emitted a 632.50 kB JavaScript entry bundle (170.25 kB gzip), a 126.96 kB CSS bundle (24.97 kB gzip), and a 238.67 kB timeline-workspace chunk. The JavaScript entry still exceeds Vite's 500 kB warning threshold; continue lazy-loading and workspace modularization rather than suppressing the warning.

## Isolated Cloudflare D1 staging — verified 15 November 2026

- The existing Cloudflare D1 database `executive-visuals-staging` is already provisioned; do not create a duplicate.
- Migration `0001_initial.sql` is recorded in `d1_migrations`. The expected `ev_users`, `ev_projects`, `ev_project_members`, `ev_project_workspace_documents`, `ev_assets`, `ev_jobs` and `ev_audit_events` tables, indexes and ownership triggers are present.
- Read-only live integrity checks returned `PRAGMA quick_check = ok`, no foreign-key violations, no projects missing workspace documents, and no orphaned assets/jobs.
- The Cloudflare Worker `executive-visuals-d1-staging` exists, and the Render staging app `EXECUTIVE-VISUALS-1` has a live deployment. PR #499's Release Integration Gate completed both `full-build-and-verification` and `isolated-d1-staging-live-acceptance` successfully.
- This is an isolated metadata/workspace staging path, not production persistence. D1's schema permits `local-staging` assets; R2 is disabled. The D1 worker uses an allowlisted staging-only local identity path; this must never be copied to production.
- No D1 rows or schema were changed during this review.

### Free-tier capacity and limits

- Supabase Free allows two free projects across organizations where the account is an owner/administrator. Both currently connected Supabase projects are already active; do not create a third project, repurpose either existing project, or upgrade the organization without an explicit cost decision.
- Cloudflare D1 on Workers Free includes 5 million rows read/day, 100,000 rows written/day and 5 GB total database storage. Workers Free includes 100,000 requests/day and 10 ms CPU per invocation. These limits suit a small metadata staging workload, not FFmpeg rendering or long-running video generation.
- Keep large media in private object storage. R2 remains unprovisioned/deferred; no card, billing setting or paid plan was changed.

## Private Google Cloud Storage mirror — merged, not activated

- PR [#600](https://github.com/Chrishem2003/EXECUTIVE-VISUALS/pull/600) is merged into main. The focused extraction includes private GCS upload/read-back verification, SHA-256/CRC32C checks, encrypted resumable-upload attempts, owner/project-scoped source records, WIF identity validation, authenticated/rate-limited API routes and a separately gated recovery maintenance task.
- The complete GitHub Quality workflow passed: application build, all 24 quality/product jobs, focused GCS unit tests, and disposable PostgreSQL integration for both GCS migrations, CRC32C immutability, source scope and recovery-attempt state transitions.
- This is a code integration and CI acceptance result, **not a real-cloud staging acceptance**. The GCS migrations were applied only to disposable CI PostgreSQL; they have not been applied to a connected Supabase environment. No real GCS bucket, IAM policy, WIF provider, or customer asset was touched.
- The runtime dependency `google-auth-library@11.3.3` is now declared and locked by PR #602, and the mainline Render build is live on that commit. This closes the missing-package blocker only. Do not enable `GEMINI_GCS_MIRROR_ENABLED` or `GEMINI_GCS_MIRROR_RECOVERY_ENABLED` until isolated database migrations, a private allowlisted GCS bucket, WIF identity/IAM, encryption key, and real-cloud upload/read-back/checksum/ownership/revocation/recovery acceptance are complete.
- After dependency resolution, configure an isolated Executive Visuals PostgreSQL/Supabase schema, a private allowlisted GCS bucket, a dedicated Workload Identity Federation or attached Compute identity, the required service-agent IAM grants, and a unique 32-byte `GEMINI_GCS_SESSION_ENCRYPTION_KEY`. Run live upload/read-back, checksum, ownership, revocation and recovery acceptance before enabling either flag.
- The GCS bootstrap rejects local user ADC and unapproved credential sources. Never use service-account key files or per-user Google Drive OAuth tokens as the GCS workload identity. Do not reuse the NEMA/shared Supabase projects or store secrets in source control.

## Hosting durability warning

- Render Free web services are for preview/testing, not production workloads. They spin down after inactivity and have ephemeral filesystems; SQLite files and local uploads are lost on restart, redeploy or spin-down. Do not accept customer uploads or claim durable production storage on the current Free web service.
- A Free Render Postgres database is not a durable long-term answer: it expires after 30 days and does not provide backups. Any database/hosting move requires an isolated target, backup/restore acceptance and an explicit cost review.

## Mainline integrations now deployed

- **PR #591:** bounded product-verification batches and CI improvements.
- **PR #592:** Paddle primary and Pesapal secondary subscription integration. Paddle recurring lifecycle and customer self-service cancellation/payment-method portal are implemented. Pesapal supports one-time checkout and authenticated manual renewal; automatic recurring schedules are not implemented. Provider checkout remains gated pending isolated database migrations, merchant sandbox credentials and end-to-end acceptance.
- **PR #593:** private Gemini Files upload, durable upload-attempt tracking, recovery leases and retention workers. Temporary Gemini Files are not the application's permanent media store.
- **PR #594:** Google Omni worker composition, approval and budget checks, private input planning, interaction ownership, provider routing, UI readiness and cost reconciliation. Its exact-head CI passed before merge. All remote execution gates remain opt-in and false by default in the checked-in example configuration.
- **PR #595:** closed as superseded by #594; do not merge the older overlapping worker bootstrap.
- **PR #596:** release-readiness reconciliation documentation.

## Hosted runtime blockers

1. **Database and identity:** production health implementation reports SQLite/local-disk storage. No dedicated isolated Executive Visuals Supabase project has been provisioned. The two connected Supabase projects are used by NEMA/shared platform workloads and must not be repurposed.
2. **Private media:** the private `executive-visuals-media` bucket and reviewed storage/RLS policies are not confirmed in an isolated application project. Keep hosted customer uploads fail-closed.
3. **Worker:** the Render workspace currently has the production web service and an older staging web service, but no separately provisioned cloud background worker. The worker entrypoint exists as `npm run start:cloud-worker`; it must not be enabled inside the web process as a substitute for an independently deployed worker.
4. **Google Drive:** implementation exists but remains opt-in until Supabase Auth, reviewed migrations, private bucket, OAuth client, redirect URI and separate encryption keys are configured and tested.
5. **Subscriptions:** provider adapters are in main, but merchant sandbox acceptance and production webhook verification remain outstanding. Do not enable live checkout or claim recurring Pesapal support.
6. **Provider generation:** Gemini/Runway/FAL remote execution requires explicit provider credentials, paid-tier confirmation, approved cost reservation, private storage and the independent worker. No generation flag should be enabled merely because the UI exposes a model option.
7. **Durability and operations:** backup/restore, hosted role isolation, signed URL expiry, queue recovery, monitoring and incident/rollback drills remain unaccepted.

## Current next steps

1. Extend the already-provisioned isolated D1 staging path only where the current schema/workspace acceptance tests prove the need; do not create another database or mutate existing production resources.
2. Keep D1 as staging metadata only until identity, storage, backup/restore, rate limits and production operational requirements are designed and accepted. Do not port the staging-only local-auth allowlist to production.
3. Resolve private durable media storage separately. R2 remains deferred; no large customer upload may fall back to ephemeral Render disk.
4. Verify Google Drive OAuth/import/export and Paddle/Pesapal sandbox lifecycle against an isolated, persistent backend. Keep provider and payment gates disabled until verified.
5. Refactor the 415 kB source entry module into feature modules and reduce the 784 kB emitted JavaScript entry bundle; preserve application behavior and add build-size regression checks.
6. Complete hosted end-to-end tests, backup/restore and security review before public release.

## Release rule

A green build, successful deployment or merged PR does not prove hosted customer acceptance. Public release requires dedicated isolated identity/database, durable private media storage, independent workers, tested backups, hosted end-to-end workflows, operational monitoring and explicit approval of recurring infrastructure/provider costs.

---

## Historical reconciliation — 14 November 2026 (superseded by the 15 November checkpoint above)

- **Current GitHub main:** `4221ec5b464820bdd3df1d1ab152cf26bc1fd098` (PR #588, FlashVSR temporal enhancement).
- **Deployment drift:** the previous verified Render production deployment recorded in this document is `6b21dc5`. This audit has not established that Render is running `4221ec5`; do not describe the latest GitHub main as deployed until the live service reports that exact commit.
- **Merged mainline slices #567–#588:** refreshed readiness records; Runway router syntax and cloud-checkpoint migration repairs; production ephemeral-upload guard and fail-closed upload readiness; reproducible Cloudflare Worker source/deployment tracking and live-API health checks; timeline fades/crossfades; optional private R2 adapter; audited publication cleanup; LPIPS and visual-quality assessment; model-backed Creative Director and persisted creative artifacts; storyboard compiler, cloud-timeline handoff and governed generation; gated FlashVSR temporal enhancement.
- **Not implied by those merges:** R2 is not provisioned or connected to customer media; FlashVSR is not enabled on Render Free and has no claimed real CUDA inference; LPIPS is an optional offline assessment, not an automatic approval; storyboard/generation paths still require the relevant model/provider approvals and runtime gates.
- **Known open integration sources:** PR #206 remains a 574-commit/180-file divergent integration candidate and must not be merged wholesale. PR #303 contains recurring-subscription lifecycle/cancellation work but is stacked on that old branch; extract it into a clean, dependency-ordered mainline PR. PRs #294 and #297 are superseded source branches for the quality-assessment and FlashVSR work already extracted in #587 and #588; do not merge them again.
- **Recurring subscriptions:** current main still lacks the Dodo recurring-subscription module and cloud subscription lifecycle-sync implementation. The existing local billing code is not proof that recurring customer subscriptions are production-ready.
- **Hosted persistence remains the critical release blocker:** the application needs a dedicated isolated Supabase project or a separately provisioned private R2 backend, correct auth/RLS/storage policies, durable worker execution, backups and hosted end-to-end acceptance. Do not reuse the connected NEMA/shared-platform Supabase projects.
- **Upload behavior is intentionally fail-closed:** production uploads must remain blocked while only ephemeral/local storage is available. Do not weaken the guard to make the UI appear functional.
- **No production settings, credentials, migrations, paid infrastructure, provider execution or deployment were changed by this reconciliation.**

## Next integration order

1. Extract recurring subscriptions from PR #303 onto a fresh branch from current main; include webhook idempotency, lifecycle transitions, customer cancellation, period-boundary and disposable-Postgres tests.
2. Extract only the still-missing Google Drive and provider-worker capabilities from PR #206, each as bounded vertical slices with exact-head CI.
3. Complete isolated hosted persistence and identity configuration before enabling customer uploads or cloud workers.
4. Verify the live Render commit, hosted authentication, upload/download, job execution, cancellation, timeline render, recovery and backup/restore.
5. Keep all paid generation and subscription collection disabled until pricing, merchant acceptance, provider credentials and operational controls are explicitly approved.

## Evidence and release rule

A successful source build or GitHub merge is necessary but not sufficient. Public release requires a dedicated isolated backend, ordinary user authentication, durable private media storage, verified backups, hosted end-to-end tests, operational monitoring and explicit approval of recurring infrastructure/provider costs.

---

## Current evidence

| Gate | Status | Evidence / remaining work |
|---|---|---|
| Source build | Latest mainline integrations merged; PR #594 checks partially complete | PRs #591–#593 are merged. PR #594 has successful build, release integration and cloud-video PostgreSQL checks; remaining exact-head product batches are still pending. |
| Latest deployment | Live on current main | Render production reports commit `2d0c8ec9497b20db3efad908b7bf7eacfa2ebcbf` as live. This is deployment evidence, not full hosted acceptance. |
| Production authentication | Pending hosted acceptance | Supabase auth/session code exists, but the dedicated application project, production configuration, RLS review and owner/editor/reviewer/viewer hosted tests are not verified. |
| Isolated identity/database | Blocked | Connected Supabase projects contain unrelated NEMA/shared-platform data. Provision a dedicated Executive Visuals project; do not reuse existing projects. |
| Durable media storage | Contracts implemented; production connection blocked | Private Supabase Storage and optional R2 adapter code exist. No dedicated production bucket, credentials, policy review or hosted media lifecycle acceptance is established. |
| Durable application database | Blocked for multi-instance use | The last verified production runtime uses SQLite/local disk. Complete isolated Postgres setup and queue/data migration before horizontal scaling; otherwise preserve single-instance constraints and tested backups. |
| Worker recovery | Code implemented; live acceptance pending | Lease-fenced worker, cancellation and publication contracts exist. A separately deployed/verified production worker and exact-host recovery tests remain outstanding. |
| Media generation | Gated | Framewise and FlashVSR paths exist, but worker-side execution and quality attestations are not established on the live host. Provider gateways remain default-off. |
| Billing and subscriptions | Provider adapters merged; hosted acceptance pending | PR #592 adds Paddle recurring lifecycle and customer portal controls plus Pesapal one-time/manual renewal. Sandbox credentials, isolated migration validation and end-to-end merchant tests remain outstanding; automatic Pesapal recurring is not implemented. |
| Security review | Partial | API tests and fail-closed guards exist. Complete hosted RLS/storage-policy review, upload isolation and dependency/security review remain outstanding. |
| Recovery / backups | Blocked | No tested backup-and-restore rehearsal for the live application database and customer media is recorded. |
| Operational monitoring | Blocked | Application-specific alerting, retention, capacity limits, incident response and rollback rehearsal are not verified. |
| User acceptance | Not run | Hosted end-to-end tests with separate roles and real media have not been recorded. |

## Mandatory staging sequence

1. Create a dedicated isolated Supabase project for this application. Do not use the existing NEMA/shared-platform projects.
2. Review and apply only this application's migration to that isolated project. Verify RLS, grants, storage policies and security/performance advisors before connecting services.
3. Complete a normal user sign-in flow. Access tokens must never be requested from ordinary users as a manual setup step. Implement session refresh, logout, email confirmation/recovery and signup abuse controls.
4. Connect the application's active asset API and UI to private object storage. Verify authorization, checksum, byte limits, cleanup and signed-link expiry.
5. Choose a persistent runtime architecture. The current SQLite/local-media approach must remain single-instance with durable disk and tested backups; for horizontal scaling, complete the Postgres queue/data migration and deploy the worker.
6. Add resource limits for concurrent FFmpeg jobs, media duration, source size, output size and disk quota. A 1 GB disk is only a smoke-test/staging allocation, not a practical multi-user media library.
7. Run hosted smoke tests: registration/login, project isolation, role checks, upload/download, job queue, cancellation, media probe, derivative creation, review/approval, timeline render and logout/session expiry.
8. Perform a backup-and-restore rehearsal, check logs/metrics, test rollback and confirm a safe support/contact path.
9. Review the provider readiness catalog and costs. Keep paid generation disabled until each provider is priced, budgeted, approved and end-to-end tested.

## Deployment guardrails

- The Render Blueprint is staging-only and points to the feature branch. Do not retarget it to `main` until release approval.
- The blueprint requires `AUTH_MODE=supabase`, `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`. Configure these only on the new isolated application service.
- The blueprint uses a persistent disk. Free ephemeral hosting is not suitable for user uploads or the SQLite database.
- Never copy service-role keys into the browser or into source control.
- Do not apply this project's migration to any existing shared Supabase database.
- Do not enable remote AI/image/video/speech providers without a price and approval gate.
- Keep original user media immutable; all edits create traceable derivatives.

## Evidence recorded on 14 November 2026

- Current GitHub main is `4221ec5b464820bdd3df1d1ab152cf26bc1fd098`, the FlashVSR temporal enhancement merge (PR #588).
- PRs #567–#588 delivered the focused source and UI slices listed in the mainline reconciliation section above. These merges do not prove the Render deployment has advanced from the last documented live commit `6b21dc5`.
- PR #578 adds an optional private R2 adapter; no R2 bucket, credentials or paid infrastructure were provisioned as part of this audit.
- PR #587 adds offline paired-reference/visual-quality assessment; it does not make AI enhancement automatically quality-approved.
- PR #588 adds the gated FlashVSR v1.1 temporal path. It remains unavailable on Render Free without an isolated compatible CUDA worker, upstream checkout, model weights, real inference self-test and separate quality-evidence attestation.
- PRs #570–#572 intentionally prevent uploads from being treated as durable when production storage is ephemeral or not verified. Do not remove those guards.
- PR #206 remains a stale, divergent source branch. PR #303 remains stacked on it. Neither is safe to merge wholesale.
- No production configuration, provider credentials, migrations, paid infrastructure, provider execution or deployment was changed by this reconciliation.

## Current video worker activation boundary

1. Install FFmpeg/FFprobe, the NCNN/Vulkan executable and selected model weights on the exact worker host.
2. Enable the image and video worker gates only for the isolated smoke test on that host, then run `npm run self-test:video-ai-upscale-worker`.
3. Review the real output and JSON report. Only after the smoke test passes may an operator set `AI_VIDEO_UPSCALE_WORKER_SELF_TEST_PASSED=true` on both API and worker.
4. Verify lease recovery, cancellation, audio/subtitle handling and derivative publication through the normal cloud queue. Temporal consistency remains uncertified and every output requires human quality review.
5. Keep customer-facing video inference disabled if private storage, durable database, worker capacity or any verification gate is missing.

## Stacked-branch integration finding

The quality and Google Drive workflows previously filtered pull requests to `main`, leaving intermediate feature/fix branches without equivalent checks. PR #566 corrects those event filters. It does not automatically rebase old branches or resolve source conflicts: each remaining stack must still be integrated bottom-up against current `main`, with current exact-head checks.

## Approval rule

A green GitHub build is necessary but not sufficient. Public release requires a dedicated isolated backend, ordinary user authentication, durable private media storage, verified backups, hosted end-to-end tests and an explicit owner approval of recurring infrastructure/provider costs.


---

## Verified infrastructure and implementation snapshot — 11 December 2026

This snapshot supersedes older deployment identifiers in the historical notes above. It records read-only observations from the connected Render and Neon workspaces and GitHub at the time of this update.

### Render services

| Environment | Service | Git branch | Latest live commit | Deployment / configuration |
|---|---|---|---|---|
| Production | `EXECUTIVE-VISUALS` | `main` | `5ba4335e6f6554e2da11716d3ecd08deee3e7511` | Free plan, one instance, Frankfurt; automatic deploy on commit. Latest listed live deployment finished 9 Dec 2026. |
| Staging | `executive-visuals-cloud-staging` | `feat/agency-business-intelligence-release-batch-2026-12-05` | `ee5c408d6e0773e4c49f32621766d3235e8327f8` | Free plan, one instance, Frankfurt; automatic deploy disabled. Latest listed live deployment finished 6 Dec 2026. |

The staging web service is not currently tracking the newer implementation pull-request branches. Do not describe PRs #1501–#1503 as deployed or staging-accepted. No Render service settings, deployments, restarts or environment variables were changed while recording this snapshot.

### Isolated Neon staging project

- Dedicated project: `Executive-Visuals-Staging-Isolated` (`hidden-boat-85273783`), AWS `us-east-2`, PostgreSQL 18.
- Default `staging` branch: `br-rapid-cherry-bemy096c`, state `ready`, updated 10 Dec 2026.
- The project is isolated from the unrelated shared-platform data. This observation confirms project/branch existence and readiness only; it does not certify every migration, RLS policy, API integration, backup or restore path.
- Do not copy production data into staging or use another product's database.

### Current implementation pull requests

| PR | Scope | Exact-head CI observation |
|---|---|---|
| #1501 | Bind Runway task identity through polling and private output ingestion | Quality, billing and financial-intelligence workflows passed. |
| #1502 | Enforce provider task receipts at the transformation executor boundary | Earlier quality run exposed incomplete test receipts. Corrected fixtures are committed at `41b41a87da4119cee5849975971a1d37fa06aa5e`; fresh exact-head CI has not yet reported. |
| #1503 | Isolate legacy SQLite workflow jobs from Neon execution | Release integration, remediation, Google Drive export recovery, billing and Neon financial integration passed; quality checks were still queued at snapshot time. |

All three PRs are open and unmerged. PR #1503 is based directly on current `main`; it is a clean extraction of the queue-isolation behavior from the older divergent PR #1056, not a wholesale merge of that branch.

### Release interpretation

- The current production Render deployment matches the current `main` commit recorded above. This is deployment evidence only, not proof of full hosted customer acceptance.
- The staging service is an older, manually controlled branch/deployment. The newer PR work remains source/CI work until an explicitly reviewed staging integration and acceptance run occurs.
- The Neon staging project is ready, but live end-to-end acceptance still needs migration-version verification, auth/tenant checks, private-storage round-trip and isolation tests, worker execution/recovery, billing/provider sandbox checks, and backup/restore evidence.
- Keep provider execution and customer charging disabled unless the exact provider, cost estimate, customer approval, remote-execution gate and settlement path have all been verified.
- Preserve the production service, all existing resources and current infrastructure configuration. No production deployment, migration, paid resource, secret change or provider request is authorized by this documentation update.


### Neon migration ledger reconciliation — read-only verification, 11 December 2026

The isolated staging branch `br-rapid-cherry-bemy096c`, database `executive_visuals`, reports exactly 13 rows in `executive_visuals.schema_migrations`:

- Applied range: `0001` through `0013`; the latest recorded migration is `0013_batch_178_audio_localization_vector_artifacts.sql`.
- The recorded source Git blob SHAs for migrations `0010`–`0013` match the corresponding source file blob SHAs on the open Batch 237 branch (`fix/batch-237-scope-provider-authorization-to-aleph2-operations-2026-12-11`).
- Current `main` contains only `0001`–`0009` under `database/neon/migrations`. Therefore migrations `0010`–`0013` are present in the open implementation stack but are not yet represented in current `main`.
- That Batch 237 branch contains additional migrations `0014`–`0021`; none of those eight migrations appear in the staging database's 13-row applied ledger at the time of this check. They must not be described as applied.
- A separate `executive_visuals_clean` database exists on the same Neon branch but has no `executive_visuals.schema_migrations` table. Do not assume it is the canonical application database or silently substitute it.

This is a source-control/ledger alignment issue, not evidence that staging needs migrations `0010`–`0013` rerun. Never replay already-applied migrations to make the ledger look current. Integrate the existing migration source in dependency order, preserve the recorded source hashes, and verify the exact migration runner/table contract before considering any future unapplied migration. No migration was applied during this inspection.


---

## Provider execution integrity refresh — 11 December 2026

This update records feature-branch verification only. It does not change the public-release decision above.

- **Batch 245 / PR #1508 — Luma Ray 3.2 task identity:** exact-head Quality, Billing and Financial Intelligence checks passed.
- **Batch 246 / PR #1509 — durable executor submission/polling receipts:** exact-head Quality, Billing and Financial Intelligence checks passed.
- **Batch 247 / PR #1512 — provider-bound submission receipts:** the Runway video-to-video submission path was corrected to return the selected provider/model identity with its task ID. Regression tests cover mismatched Runway polling model receipts and compatibility with older status responses that omit the optional model field. Exact-head Quality, Billing and Financial Intelligence checks passed.
- **Batch 248 / PR #1516 — FAL queue status request identity:** the FAL async client now verifies the exact request ID echoed by every status response. Missing or mismatched IDs fail closed; the durable worker quarantines the mismatch instead of retrying ambiguous provider work. Regression tests cover missing, mismatched and exact IDs, plus queue-state preservation. Exact-head Quality, Billing and Financial Intelligence checks passed.
- **Duplicate provider drafts #1506, #1507, #1510, #1511, #1513, #1514 and #1515 were closed after their relevant changes were carried into the current stacked implementation.** The active provider sequence remains stacked and unmerged: #1508 → #1509 → #1512 → #1516.
- These branches have not been merged to `main`, deployed to production, or accepted through a live staging provider run. Passing CI is not a substitute for staging acceptance, credentials, spend-limit approval or private-output verification.

### Remaining release gates

1. Complete the mainline PostgreSQL workflow cutover tracked by [#953](https://github.com/Chrishem2003/EXECUTIVE-VISUALS/issues/953); the feature-branch worker implementations do not prove that the main API has one durable source of truth.
2. Complete private object-storage upload/read-back, tenant-isolation, cleanup and restore acceptance without provisioning paid infrastructure.
3. Complete one explicitly approved, non-production Aleph 2.0 run with a fixed spend ceiling and verified cost settlement.
4. Complete backup/restore rehearsal, operational monitoring/alerts, and Paddle/Pesapal sandbox/webhook reconciliation.
5. Complete the customer-facing brief-to-delivery journey and verify that all displayed capabilities are backed by real execution paths.

**Safety boundary:** no production deployment, hosted migration, staging restart, paid provider generation, live checkout, new paid infrastructure, destructive cleanup or production data change was performed as part of this refresh.
