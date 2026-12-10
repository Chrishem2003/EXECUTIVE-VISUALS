# Current release status — 10 December 2026

**Public release decision: NOT APPROVED.** This checkpoint distinguishes source changes, exact-head CI, live staging acceptance and production acceptance. These states are not interchangeable.

**Current GitHub main:** `5ba4335e6f6554e2da11716d3ecd08deee3e7511` (read-only branch-head check on 10 December 2026). **Latest production deployment:** not re-verified; do not infer deployment from GitHub main.

## Latest engineering refresh — 10 December 2026, evening

The current feature work remains isolated from main and from production.

- **Private-media temporary cleanup — PR #1497 / Batch 234:** the shared temp-directory cleanup boundary now covers Runway source video, Seedance reference audio and Aleph 2.0 visual QA. A cleanup failure is non-retryable, quarantined and recorded with a path-free SHA-256 fingerprint. The first exact-head run caught an incorrect test tuple index; the test was corrected in commit `acb4a29dc93a75f41b58e712da7bb39d9a5cc04f`. All four workflows passed on `acb4a29dc93a75f41b58e712da7bb39d9a5cc04f`. A follow-up hardening commit `bc10d37ddfafc7b74e9718da781ecdf9a54b67e0` removes enumerable raw filesystem errors from the cleanup exception and adds path-free serialization assertions; exact-head CI for that newer commit is running. PR #1497 is temporarily draft pending that rerun; no staging acceptance or paid provider run is claimed.
- **Series Producer OTIO review/recovery — PRs #1492–#1496:** Batches 540–543 share a canonical plan fingerprint, restore immutable revision history, verify revision-detail receipts and match restored approvals to the exact plan snapshot. PRs #1492, #1493, #1494 and #1496 are ready for review and remain stacked/unmerged. PRs #1493 and #1496 passed all five observed workflows; their Cloudflare production deploy steps were skipped. PR #1494 passed Quality, Neon PostgreSQL, Billing and Financial Intelligence; its separate Cloudflare workflow was cancelled. No Cloudflare production deploy was performed.
- **Aleph 2.0 staging gate — issue #994:** the real dependency factory and dedicated worker composition exist in the feature stack, but hosted transformation migrations, private-storage read-back/tenant isolation, linked-workspace billing readiness and one owner-approved non-production run with an explicit spend ceiling remain outstanding. Do not mark the end-to-end Aleph path accepted.
- **PostgreSQL workflow cutover — issue #953:** the target remains the Supabase application-state + Neon durable-execution architecture. The old SQLite workflow executor is not considered cut over on main; do not dual-write or attempt historical recovery without a verified backup/host recovery path.
- **Productization — issue #1196:** first-run customer journey, integrated studio navigation, private asset lifecycle, timeline handoff, agency campaign delivery, commercial billing and customer profitability still require end-to-end product acceptance.

The mainline Runway Model Router adapter already exposes a non-billable `preflight` using the documented `dryRun: true` route/cost estimate without creating a task. This applies to `POST /v1/generate/video` only; it is not a preflight for direct Aleph 2.0 `POST /v1/video_to_video`. Neither path replaces Executive Visuals' own approval, spend ceiling, reservation, actual-cost reconciliation and immutable ledger controls. See [Runway Model Router dry run](https://dev.runwayml.com/learn/choosing-the-right-model) and [current API model/pricing guide](https://dev.runway.com/learn/ai-video-api-pricing).

## 10 December implementation and verification snapshot

The following source changes are integrated only into their respective feature-branch stacks. They are not merged to GitHub main or deployed to production.

- **ElevenLabs audio safety — PRs #1472–#1478:** merged in sequence into the ElevenLabs feature stack after exact-head financial, billing and quality checks passed. Includes ambiguous-submission reservation safety, transport-failure fencing, revision checks, bounded private downloads, lossless verification and bounded generated-audio output.
- **Governed Aleph 2.0 composition and worker lifecycle — PRs #1458, #1483–#1485 and #1487:** merged into the stacked Aleph feature branches after exact-head checks passed. Includes canonical runtime composition, private source/output handling, QA, provider keyframe timestamps, dedicated worker integration, exact submission evidence and Neon lifecycle safeguards.
- **Series Producer OTIO integrity and recovery — PRs #1462–#1466:** merged sequentially into the OTIO feature stack after exact-head financial, billing and quality checks passed. Includes canonical approval JSON, immutable checksums, full history verification, bounded reads and atomic recovery.
- **Series Producer OTIO review — PRs #1480 and #1482:** merged into the OTIO feature stack after quality, financial and PostgreSQL checks passed. The Cloudflare workflow's production deployment step was explicitly skipped; no production deployment was performed.
- **Runway usage and exact-cost reconciliation — PR #1488:** merged into the Aleph feature branch after exact-head financial, billing and quality checks passed. Includes provider-accepted timestamp enforcement, strict usage pagination/record validation, null-task workspace row handling and exact integer Aleph cost validation.
- **PostgreSQL 17/18 OTIO acceptance — PR #1489:** merged into the OTIO feature stack after all exact-head financial, billing and quality checks passed. Both PostgreSQL 17 and 18 acceptance/restore jobs passed using disposable CI databases; no hosted database was changed.
- **PR #1486** is the earlier OTIO acceptance branch with a stale base; #1489 carries the reconciled version.
- **PR #1479** is this release-truth documentation checkpoint. It is not permission to merge to main or deploy.

## Release blockers still open

1. End-to-end durable workflow execution and a single PostgreSQL source of truth; see [#953](https://github.com/Chrishem2003/EXECUTIVE-VISUALS/issues/953).
2. Real transformation dependency composition, private media input/output, QA, billing evidence and one explicitly approved staging run; see [#994](https://github.com/Chrishem2003/EXECUTIVE-VISUALS/issues/994).
3. Atomic OTIO conform application and persisted timeline revision evidence; see [#1266](https://github.com/Chrishem2003/EXECUTIVE-VISUALS/issues/1266).
4. Unified customer journey, first-run UX, real API/persistence, campaign handoff, profitability and release truth; see [#1196](https://github.com/Chrishem2003/EXECUTIVE-VISUALS/issues/1196).
5. Private object-storage round-trip and tenant-isolation acceptance, backup/restore rehearsal, operational alerts and Paddle/Pesapal sandbox/webhook reconciliation.

## Safety and deployment boundary

- Preserve the existing production + one canonical staging service architecture.
- No production deploy, live migration, staging restart, paid provider generation, public uploads, live checkout, new paid infrastructure, secrets change, or destructive cleanup is authorized by this checkpoint.
- The historical SQLite source is not considered recoverable without a verified pre-existing backup or host-support recovery path. Do not redeploy/restart the Free staging service to attempt recovery.
- Merge only after exact-head CI, stack/base review and the relevant acceptance evidence. Draft PRs and green CI are not proof of live acceptance.

---
## Historical checkpoint — 8 December 2026

## 8 December 2026 verified implementation status (historical)

- The active application workflow executor on main (`server/workflow-executor.mjs`) still imports the SQLite-backed `db.mjs` helpers and performs synchronous SQLite reads/writes for workflow runs, node runs, project workspace context, asset authorization and model usage. The separate Neon runtime and cloud workers do not yet replace the API workflow dispatcher. See [workflow cutover blocker #953](https://github.com/Chrishem2003/EXECUTIVE-VISUALS/issues/953).
- The end-to-end productization tracker remains open: [#1196](https://github.com/Chrishem2003/EXECUTIVE-VISUALS/issues/1196). The public customer path must not be represented as complete until the customer UI, real API/domain paths, authorization, persistence and tests all work together.
- The latest workflow implementation stack is still open and unmerged: [#1332](https://github.com/Chrishem2003/EXECUTIVE-VISUALS/pull/1332), [#1337](https://github.com/Chrishem2003/EXECUTIVE-VISUALS/pull/1337), [#1339](https://github.com/Chrishem2003/EXECUTIVE-VISUALS/pull/1339), [#1340](https://github.com/Chrishem2003/EXECUTIVE-VISUALS/pull/1340) and [#1341](https://github.com/Chrishem2003/EXECUTIVE-VISUALS/pull/1341). Review stack order and exact base/head relationships before merging.
- Batch 449 PR #1341 adds a gated FFmpeg-to-Neon workflow adapter. At the 8 December 2026 audit, its exact head had 22 successful checks, 8 queued/in progress, 1 skipped and no reported failures. This is **pending CI**, not a passing exact-head run. Its runtime adapter factory still requires a real staging composition with the tenant-scoped asset repository, cloud-media executor and durable compute-cost settlement callback.
- PR #1337 latest exact-head CI now has a successful current run: 33 checks passed and 1 was skipped. A separate earlier attempt on the same head had 27 cancelled jobs; those cancellations are historical and are not the latest run result. Live private-storage upload/read-back and tenant-isolation acceptance are still outstanding. A green code build alone is not live storage acceptance.
- The active SQLite source/history on the Free staging filesystem is not considered safely recoverable. No redeploy/restart or new export endpoint is an acceptable recovery experiment. Reconcile historical records only from an independently verified WAL-consistent backup or an independently verified host-support recovery path.

## Release blockers that remain

1. One PostgreSQL source of truth for workflow runs, nodes, approvals, cancellation, recovery, workspace context, asset authorization, usage and cost accounting; no SQLite fallback or dual-write.
2. Durable queue/worker lease, heartbeat, fencing, retries, cancellation, crash recovery and duplicate-delivery acceptance.
3. Private object-storage upload/read-back, tenant isolation, revocation, publication and recovery acceptance on the canonical staging service.
4. Exact provider quote → explicit approval → reservation → execution → actual-cost settlement/refund/release with idempotent ledger evidence.
5. Complete customer journey: brief → editable storyboard → approved generation → private assets → timeline → finishing/QC → client review → delivery receipt.
6. Paddle/Pesapal sandbox and webhook/entitlement reconciliation, tested backups/restore and operational alert delivery.
7. Fresh exact-head CI and manual staging acceptance for every release-critical stack.

## Safety and deployment boundary

- Keep the existing production + canonical staging service architecture. Do not add services or paid infrastructure.
- No production deploy, production schema change, shared database migration, staging restart, paid provider execution, public uploads or live checkout is authorized by this checkpoint.
- Do not request or place secrets in chat or source control.
- Mark each capability separately as **merged**, **CI verified**, **staging accepted** or **production accepted**. These states are not interchangeable.

Historical checkpoints below are retained for audit context; the dated status above supersedes their older "current" labels.

---

# Current release status — 18 November 2026

GitHub `main` now includes the verified 17 November production-editor and media-reliability batch through PR #696, merge commit `f5131d1b6635cc995a2b6202a3c38db3659c575c`. Merged work includes: PR #691 bounded cleanup of abandoned B2 multipart sessions (worker disabled by default); PR #692 bounded browser part-upload retries with fresh signed URLs; PR #693 eight validated directional wipe/slide transitions in local/cloud FFmpeg rendering; PR #694 accurate browser preview composition for those transitions; PR #695 live storyboard-to-timeline attachment status; and PR #696 validated attachment of authorized, probed project videos to exact storyboard shots as editable clips with lineage and undo/history support.

These merges improve the editor and upload code paths; they do **not** change the public-release decision. Cloud storage, B2 and remote provider execution remain fail-closed until their separate operator configuration and live acceptance gates pass. In particular, issue #663 still requires protected `SUPABASE_SERVICE_ROLE_KEY` configuration on the dedicated cloud-staging service and successful isolated staging acceptance for auth, private media, project isolation, timeline persistence, durable queue/worker recovery and the complete creative-production journey. Do not request or commit the secret in chat or source control.

The production runtime is still not approved for customer uploads or public launch until durable hosted persistence, isolated identity/database configuration, private object storage, worker recovery, backup/restore, billing acceptance and operational monitoring are verified. Preserve production and shared NEMA/platform resources; do not repair shared Supabase migration history or apply this repository's migrations to a shared/production database. See [P0 cloud staging and end-to-end pipeline acceptance](https://github.com/Chrishem2003/EXECUTIVE-VISUALS/issues/663) and [Public release gates](docs/PUBLIC-RELEASE-GATES.md).

---


GitHub `main` is at `563e2d0fe8642449ac4dc222cff666da8f5a4ab7`. PR #685 adds bounded-memory incremental SHA-256 for the B2 multipart upload client: source files and each part are hashed in 8 MiB slices rather than loading the entire media file into one ArrayBuffer. The B2 workflow itself remains fail-closed and is not activated by this checksum improvement.

Render production deployment `dep-dbua35fb9u1s73a9rmqg` and the separate `executive-visuals-cloud-staging` deployment `dep-dbua35fb9u1s73a9rmag` both completed successfully on this commit. The API process started and Render marked both services live. Both remain Free preview/testing services, not a public-ready hosted production system.

**Public release remains NOT APPROVED.** The production API still uses SQLite/local-disk persistence, and the Render Free filesystem is ephemeral. Do not accept customer uploads or claim durable customer storage on the current production service. The new B2 workflow is not available to customers until the additive Supabase migration is applied to an isolated Executive Visuals database, a private B2 bucket and exact-origin CORS are configured, and end-to-end upload/resume/authorization/revocation/recovery acceptance passes.

PR #685 passed all 30 exact-head checks before merge. The merge commit's mainline checks are still running; at the latest read, 17 had succeeded, 3 were in progress, 7 queued, one was skipped, and the only failure was Supabase Preview. Build and deploy checks for Render and the Cloudflare workflow completed; the Cloudflare production Worker deploy step was skipped because `CLOUDFLARE_API_TOKEN` is not configured, so no Cloudflare production Worker or static assets were changed. Supabase Preview reports: `Remote migration versions not found in local migrations directory.` A read-only comparison found that the connected shared staging database has 96 migration records, only 4 exact filename-version matches, 81 same-name migrations with different timestamps, and 11 remote-only migration names (including NEMA/shared-AI and API-schema changes). Do not repair this by resetting or rewriting the shared migration history, or by applying migrations to a shared/production database. See [Public release gates](docs/PUBLIC-RELEASE-GATES.md).

The Cloudflare D1 workspace remains an isolated metadata/workspace staging path, not production persistence or large-media storage. The GCS mirror is in main but remains deliberately inactive: no real GCS bucket, WIF identity/IAM or live upload/read-back acceptance has been configured. `google-auth-library@11.3.4` is already declared and locked; dependency resolution is no longer the outstanding GCS blocker. See [Public release gates](docs/PUBLIC-RELEASE-GATES.md).

Paddle is the primary and Pesapal the secondary billing provider. Merchant sandbox acceptance and production webhook verification remain outstanding; Pesapal automatic recurring billing is not implemented. Keep live checkout and paid remote generation disabled until their respective isolated infrastructure, approval, budget and billing gates pass.

The latest Render build emits a 632.50 kB JavaScript entry bundle (170.25 kB gzip), a 126.96 kB CSS bundle (24.97 kB gzip), and a 238.67 kB timeline workspace chunk. The JavaScript entry still exceeds Vite's 500 kB warning threshold. Further lazy-loading and route/workspace modularization remain the next frontend performance milestone, not a substitute for release gates.

---

## Storage persistence and deployment checks

See [Storage persistence status and deployment truth](docs/STORAGE-PERSISTENCE-TRUTH.md). Configure an operator-confirmed volume only after verifying the host mount, and test backup/restore separately.

# CHRISHEM EXCLUSIVE VISUALS

**One integrated visual-production system — from creative brief to reviewed deliverable.**

CHRISHEM EXCLUSIVE VISUALS is a provider-neutral platform for creative planning, media ingest, graph workflows, local processing, editing, enhancement, localization, review and campaign production. The implementation is original and based on publicly observable product behavior and public developer documentation.

## Isolated staging update — 15 November 2026

The Cloudflare D1 staging foundation is already provisioned and has passed its isolated live acceptance workflow (PR #499). The existing `executive-visuals-staging` D1 database records migration `0001_initial.sql`; read-only checks confirm SQLite integrity, no foreign-key violations, complete project workspace documents and no orphaned assets/jobs. The staging Worker and Render staging deployment are present. This is **metadata/workspace staging only**: R2 is disabled, assets are not durably stored in object storage, and the staging-only local-auth allowlist must never be enabled in production.

Do not create a third Supabase Free project or repurpose the two existing Chrishem Autos projects. Supabase Free allows two projects across organizations where the account is an owner/admin, and both existing projects are active. Cloudflare D1/Workers Free can support limited metadata staging (D1: 5M rows read/day, 100K rows written/day, 5 GB total; Workers: 100K requests/day, 10 ms CPU/request), but it is not a video-rendering runtime. No D1 data/schema, R2, billing setting, card or production service was changed during this review. See [Public release gates](docs/PUBLIC-RELEASE-GATES.md).

## Workspaces
- Creative direction, research, briefs, scripts and storyboards. The AI Director now includes a deterministic Creative DNA compiler for audience promise, emotional journey, hook angles, visual grammar, sound identity, proof checks and platform cut planning.
- Workflow canvas, typed media ports, server-side validation and targeted run planning.
- Multi-track editorial timeline with frame-based trims, splits, clip movement, review markers, interchange export and local MP4 master rendering (H.264 video, synchronized AAC audio, still-image overlays and burned-in SRT/VTT captions). One-click independent variants preserve the original and provide structural comparisons for clip, timing, source-trim, marker and creative-intent changes.
- Intent-linked editing: clips can record the story beat, audience promise, purpose and proof reference they serve; a bounded, timestamped decision ledger preserves creative direction changes.
- Character, voice, identity, wardrobe and consent records.
- Cinematic shot planning and continuity.
- Image and video production planning.
- Voice, transcription, translation and localization.
- Media enhancement, repair and derivatives.
- Campaign and multi-format production.
- Asset library, provenance and version lineage.
- Project collaboration with owner, editor, reviewer and viewer roles.
- Timecoded review comments, approvals and change requests.
- Operations, capability readiness and audit history.

## AI upscaling integrity and quality gate

The local Real-ESRGAN NCNN adapter validates source image dimensions, enforces safe pixel limits, checks output image signatures and requires exact 2×/3×/4× output dimensions. It refuses to overwrite source/output files and keeps execution self-tests separate from visual-quality approval.

Visual quality is not marked verified until representative portrait, fine-texture, text/graphics, animation and low-light/noisy fixtures have valid provenance-pinned benchmark records and independent human review. See [AI upscaling integrity and quality gate](docs/AI-UPSCALE-QUALITY-EVIDENCE.md).

AI upscaling remains fail-closed unless the executable, allowlisted model weights and explicit worker enablement are configured. No paid inference provider is enabled by default.

The Enhancement Lab exposes a read-only, per-model readiness summary for the general-purpose and anime presets, separating installation, execution self-tests and reviewed quality evidence. Presets remain disabled until the server confirms the model-specific quality gate; the panel does not run inference or incur provider charges. The Asset Library exposes the actual 2×/3×/4× actions only when that same server-side gate passes, and stores each result as a separate derivative with source lineage.

## Runtime milestone
The application now includes a local API service with:
- Local account registration and sign-in for development.
- User-owned projects, project-scoped creative workspace documents and optimistic revision checks.
- Binary media uploads to local disk with SHA-256 integrity metadata.
- Asset ownership isolation and original/derivative relationships.
- Persistent workflow records and an observable job/event queue with renewable leases, stale-worker recovery, bounded retries, backoff and cross-process cancellation polling.
- A local FFmpeg media adapter for probe, thumbnail, transcode, audio extraction, proxy generation and master-timeline rendering with synchronized audio, still-image overlays and burned-in captions when FFmpeg/FFprobe are installed.
- Explicit rejection of unimplemented image/video/speech generation; no fake success. A server-side text gateway is available but disabled by default, requires a completed upstream human-approval node, and requires explicit remote-access opt-in for non-local endpoints.
- Audit events, idempotency keys, upload limits, secure cookies, restrictive content security policy and server-side credential boundaries.
- Persistent creative briefs, shot lists, characters, scripts and variants stored per project with optimistic revision conflicts.
- Searchable capability atlas with 110 definitions across 23 domains.

The browser and API run together in development. SQLite and media files are stored under `data/`, which is ignored by Git. Back up that folder if you need to preserve local work.

## Run locally
```bash
npm install
npm run dev
```
Open the Vite URL (normally http://localhost:5173). The API health endpoint is http://127.0.0.1:4179/api/health.

For media processing, install FFmpeg and FFprobe and ensure both executables are available on PATH.

## Verify
```bash
npm run typecheck
npm run build
npm run verify:server
npm run verify:provenance
```

## Production boundary
Production mode refuses local-password authentication. Configure a trusted identity provider, persistent storage, HTTPS, rate limits and deployment-specific security controls before exposing the service. Do not attach this project to another product's database. A dedicated database migration is included for review but is not automatically applied.

Actual image/video generation, speech/dubbing, timeline preview playback, transitions, effects, animated/video overlays, multi-host cloud storage, live collaboration and publishing are not considered complete until their adapters and end-to-end tests pass. The text gateway records usage but does not calculate provider pricing; verify cost before enabling a remote/billable endpoint.


## Staging deployment

A Docker-based Render Blueprint is provided in `render.yaml`. It uses a private 1 GB persistent disk mounted at `/var/data`; the API refuses to start when the required mount is absent, preventing accidental use of an ephemeral filesystem. The staging blueprint requires Supabase authentication (SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY must be configured as Render secrets) and one worker process. The runtime currently accepts a Supabase access token in its sign-in gate; a polished email/password and refresh-session flow remains a release blocker. Its lease-based queue supports multiple processes only when they share the same SQLite database and media volume. Do not deploy this blueprint on the free ephemeral plan for user data. Review the monthly compute and disk charge before creating the service.


## Research and implementation records
- [Product North Star and Master Build Plan (2026)](docs/PRODUCT-NORTH-STAR-AND-MASTER-BUILD-PLAN-2026.md) — canonical competitive discoveries, original feature strategy, domain model, phased backlog and acceptance evidence.

- [Asset provenance and Content Credentials](docs/ASSET-PROVENANCE-AND-CONTENT-CREDENTIALS.md) — upload-bound integrity records, verification API and the separate C2PA integration path.
- [AI Upscale Quality Evidence](docs/AI-UPSCALE-QUALITY-EVIDENCE.md) — model-specific execution/quality gates and the offline reviewed-benchmark evidence contract.
- The local AI upscaler pins source-file identity and metadata across inference and rejects/deletes derivatives if the source changes mid-job.
- [Protected C2PA signer architecture](docs/C2PA-PROTECTED-SIGNER-ARCHITECTURE.md) — callback-based KMS/HSM boundary, key isolation, audit controls and release gates.


- [Public release gates](docs/PUBLIC-RELEASE-GATES.md)
- [Product integration and scale plan](docs/PRODUCT-INTEGRATION-AND-SCALE-PLAN.md)
- [Implementation status](docs/IMPLEMENTATION-STATUS.md)
- [Cross-ecosystem capability expansion](docs/CROSS-ECOSYSTEM-CAPABILITY-EXPANSION.md)
- [Expanded capability atlas](docs/EXPANDED-CAPABILITY-ATLAS.md)
- [Additional workflow research](docs/ADDITIONAL-WORKFLOW-RESEARCH.md)
- [Adapter contract](docs/ADAPTER-CONTRACT.md)
- [Original creative intelligence and innovation atlas](docs/ORIGINAL-CREATIVE-INTELLIGENCE-AND-INNOVATION-ATLAS.md)


## Content Credentials and asset provenance

Application-level SHA-256 provenance records are created for uploads. An authenticated `GET /api/assets/:assetId/c2pa` endpoint inspects embedded C2PA manifests with the pinned official CAI Node SDK, distinguishes trusted, valid-but-untrusted, invalid and absent credentials, and checks the stored asset checksum before and after parsing. This is not a signing service or rights/factual-accuracy verification. See `docs/ASSET-PROVENANCE-AND-CONTENT-CREDENTIALS.md`. Signer-injected C2PA transformation preservation now covers cloud media, local SQLite media and local/cloud timeline rendering. Multi-source timelines carry each credential-bearing source as an ingredient; outputs are re-hashed after signing and are not published if any known source credential cannot be preserved. No production signer is configured, so C2PA-bearing transformations remain blocked until an approved signer and trust policy are supplied. Run `npm run verify:provenance` to exercise the real CAI SDK verifier/signing fixture and local SQLite media transcode round-trip; the latter requires FFmpeg and FFprobe. The fixture key is public test-only material and must never be used for real assets. See `docs/ASSET-PROVENANCE-AND-CONTENT-CREDENTIALS.md`.


### Trust & provenance workspace

Open **Manage → Trust & provenance** in the app to see the completed Content Credentials stages, their verification evidence and the remaining release gates. The page links directly to the Asset Library inspection flow and the PR/CI evidence. It deliberately separates completed implementation from production sign-off; no KMS/HSM, neural model, or staging gate is marked complete without its own evidence.


The current app upload allowlist overlaps the CAI core format list for nine image/audio/video formats: JPEG, PNG, WebP, GIF, MP3, WAV, M4A, MP4 and MOV. WebM, MKV and OGG are ingestable by the app but are not listed in the current CAI core supported-format table, so do not assume C2PA signing/preservation support for them. The format round-trip matrix verifies the nine overlapping formats. The recovery suite also includes a 96 MiB streaming preservation stress point; near-limit memory/throughput certification remains a separate release gate.

Open **Manage → Trust & provenance** in the app for the implementation ledger, test evidence and remaining release gates. Open **Manage → Asset library** to inspect Content Credentials on individual image, audio and video assets.


## Signed-in account display

The application shell now surfaces the authenticated account in the persistent top bar and sidebar. The overview dashboard also shows the signed-in email, authentication mode, active project and project role, with direct access to the account/runtime console and sign-out. The display is populated from the authenticated `/api/me` response and the currently selected project membership; it does not expose internal account IDs or session tokens. On narrow screens the top-bar identity collapses to an accessible avatar control to preserve workspace space.


Project collaboration in the Runtime Console now includes a visible member list, each member's access role and owner-only add/remove controls. Adding a member requires an existing account in the workspace; the UI explicitly states that it does not send an email invitation. Editor, reviewer and viewer roles remain enforced by the API.


The in-app **Release readiness** workspace provides the current merged/in-progress/blocked inventory. See [Full-System Release Readiness](docs/FULL-SYSTEM-RELEASE-READINESS.md) and [Persistence and Release Blockers](docs/PERSISTENCE-AND-RELEASE-BLOCKERS.md) for detailed dependencies and infrastructure requirements.


### AI upscaling worker memory recovery

When NCNN tile size is left on automatic, recognized GPU-memory allocation failures trigger bounded retries with smaller tiles (256 → 192 → 128 → 96 → 64 → 32). Explicit tile settings are preserved. Failed partial outputs are removed, and successful fallback attempts are recorded in derivative processing metadata for review. See [AI upscale quality evidence and benchmark operations](docs/AI-UPSCALE-QUALITY-EVIDENCE.md).
AI upscaling also checks projected output dimensions and pixel count before starting inference. Requests above the bounded worker pixel budget are rejected before launching the GPU process; this complements, rather than replaces, the existing output-byte limit.


AI upscale integrity now detects alpha-bearing PNG/WebP sources, rejects JPEG output for transparent sources before inference, and rejects/deletes derivatives when the output drops transparency. Channel-presence validation does not claim pixel-perfect matte fidelity; quality review remains required.


The NCNN/Vulkan adapter rejects high-bit-depth PNG and JPEG sources until that execution path has passed independent precision-preservation tests. Source/output sample depth is recorded in derivative provenance when available. The Python Real-ESRGAN implementation's documented 16-bit capability is not assumed to apply to the separate NCNN executable.


## Cloudflare D1 staging foundation

The isolated D1 metadata schema, tenant-scoped repository adapter and staging Worker are deployed. The Worker is available at [the isolated staging endpoint](https://executive-visuals-d1-staging.chrishem.workers.dev); its live edge health and D1 health checks return HTTP 200, while anonymous project access returns HTTP 401. A read-only D1 audit confirmed migration `0001_initial.sql`, all seven `ev_*` tables, and zero application rows. The current-main same-origin `/api/d1/*` proxy and its authenticated-cookie regression test are merged; the proxy remains disabled in production because `D1_STAGING_WORKER_URL` has not been configured there. No authenticated browser workspace round-trip has been run. The implementation maps an already verified external identity subject to a D1 principal and stores metadata only; it does not store passwords, tokens, media bytes or provider credentials. See [D1 Staging Foundation](docs/D1-STAGING-FOUNDATION.md). Run `npm run verify:d1` for local schema, repository and Worker authentication tests. The Worker uses the existing Render authentication endpoints and `/api/me` to verify the session and derives the D1 principal from that verified identity; it does not accept client-supplied owner IDs. It exposes only `/api/d1/*` plus login/logout and `/api/me`; all production business routes (projects, assets, jobs, etc.) are blocked. Do not redirect the live `/api/projects` API to D1 until dependent routes and data migration are complete.


## Governed video workflow contract

The current-main implementation defines the immutable `video.generate` request and owner/project-scoped private source resolver. It is a preparatory security boundary only; it does not enable paid generation or claim the full workflow-to-cloud job lifecycle is complete. See [the contract and verification boundary](docs/VIDEO-WORKFLOW-CLOUD-CONTRACT.md).
