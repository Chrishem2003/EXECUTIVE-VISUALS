# Batch 214 — governed Aleph 2.0 dependency composition

## Delivered

- Adds a default-off, explicitly allowlisted `runway:aleph2` provider profile to the existing Neon staging provider registry.
- Reuses the provider registry's existing private asset repository, Neon object storage, source resolver, private output ingestor and owner/project authorizer.
- Uses Runway's direct video-to-video adapter and the linked-workspace per-generation usage resolver; no Model Router configuration or second provider client is required.
- Composes the transformation adapter inside the canonical Neon runtime using the existing pool, queue, plan/task repositories, workflow asset repository, financial ledger and customer-credit policy.
- Resolves source and keyframe bytes from owner/project-scoped private asset metadata, checks size/SHA-256, and probes the actual source media before provider upload.
- Verifies source and keyframe owner/project/media type/size/SHA-256, canonical private object paths and storage readiness receipts before signing or downloading.
- Binds QA evidence to the exact job, plan, task, provider task and request hash; the full report is stored with the published workflow asset.
- Persists the provider-accepted submission timestamp using additive Neon migration 0022; actual-usage reconciliation requires that timestamp and the exact provider task ID. The PostgreSQL verification also asserts the timestamp/provider-task consistency constraint, and repository tests reject missing or malformed acceptance timestamps before the submitted transition.
- Tags Runway Aleph 2.0 tasks with opaque job/task IDs for linked-workspace usage attribution; no user PII is sent in provider tags.
- Publishes outputs by copying verified private bytes into the canonical owner/project/asset workflow object path, then registers and re-reads the durable workflow asset receipt.
- Runs technical media QA using FFprobe stream/duration/frame checks and a complete FFmpeg decode with `-xerror`; hard failures block publication, while unrun optional signal checks remain explicit review warnings in the durable QA evidence.
- Reconciles Runway's exact task-level linked-workspace usage and refund rows, then applies the existing USD-to-customer-credit policy and idempotent Neon settlement RPC.
- Persists provider cost evidence through the transformation executor result and rechecks the queue lease before customer-credit settlement.
- Adds focused tests for factory gates, source resolution, provider submission, private output promotion, technical QA and financial settlement.

## Explicit enablement

The composition remains disabled unless the staging worker is deliberately configured with:
- `NEON_VIDEO_TRANSFORMATION_WORKER_ENABLED=true`
- `RUNWAY_ALEPH2_ENABLED=true`
- `RUNWAY_ALEPH2_ALLOW_REMOTE=true`
- `RUNWAY_WORKSPACE_USAGE_ENABLED=true`
- `RUNWAY_ALEPH2_OUTPUT_HOSTS` containing an explicit bounded HTTPS hostname allowlist
- The existing staging, storage, database, provider API-key and customer-credit configuration

The factory checks linked-workspace billing readiness during startup before the worker is constructed. It does not start a generation during construction.

## Known acceptance boundary

This is a source-level integration batch, not a live acceptance run. The operator-triggered staging run in issue #994 is still separate and requires an approved non-production asset and explicit spend ceiling. Migration 0021 is source-controlled but not applied. Exact submission-time binding is implemented in code and requires staging-only migration approval, migration application, readiness verification and an end-to-end usage reconciliation before acceptance. No production run or spend is authorized here.

## Safety

No provider generation, hosted database/storage write, migration application, secrets mutation, billing activation, paid infrastructure, Render configuration change, deployment, restart, production change, merge or deletion was performed. All new provider/worker gates remain default-off. The historical SQLite source and canonical staging service remain untouched.


## Batch 471 — canonical storage-client identity closure

- The dependency composer now requires the exact same validated private-storage client object passed by the Neon runtime and provider registry. Matching endpoint strings alone are insufficient: a second client could carry different credentials, signing behavior or request policy.
- Source signing, provider ingestion and canonical publication therefore share one storage instance; no parallel client or credential set is accepted.
- Regression test proves a duplicate client aimed at the same endpoint is rejected before any provider submission.
- Run `npm run verify:aleph2-governed` for the consolidated adapter, dependency, worker and runtime test suite.
- This is code/test closure only. Disposable PostgreSQL crash/replay/tenant-isolation integration and the operator-triggered live staging run remain separate acceptance requirements. The live run still requires owner approval of a non-production test asset and explicit spend ceiling.
