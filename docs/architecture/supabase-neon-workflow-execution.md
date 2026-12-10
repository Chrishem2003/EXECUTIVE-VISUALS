# Supabase + Neon workflow execution boundary

## Ownership

- Supabase `executive_visuals.workflows` is the canonical workflow-definition store.
- Supabase `projects`, `project_members`, and `project_workspace_documents` are the canonical project-access and workspace-context sources.
- Neon stores immutable execution snapshots, workflow runs, node checkpoints, worker leases, private workflow assets, provider reservations, settlement records, and durable job events.
- The SQLite workflow executor is not a fallback when durable workflow dispatch is enabled.

## Server-side access

`supabase-project-access.mjs` uses the Supabase server credential and the `executive_visuals` PostgREST profile. It resolves project owners and member roles before exposing project, workspace, or asset context. Read access includes viewer/reviewer/editor/owner; write access is limited to editor/owner; approval access is limited to reviewer/editor/owner.

`supabase-workflow-repository.mjs` reads and writes the existing Supabase workflow table using the encrypted browser-session JWT for PostgREST requests, so Supabase RLS enforces the user identity atomically. The server key is only the API key; it is not used as the request identity for workflow CRUD. Updates use optimistic revision matching. Graph fingerprints are deterministic. Personal workflows remain owner-scoped.

`supabase-neon-workflow-api.mjs` snapshots a Supabase workflow and submits the immutable snapshot to the Neon execution application. An optional idempotency key deterministically binds a request to one run ID. Run reads, approvals, and cancellation are served from Neon.

## Neon database role setup

Migration 0015 creates the non-login capability roles `executive_visuals_api_login` and `executive_visuals_worker_login`. Before staging enablement, identify the actual API and worker login roles from the approved Neon connection strings and grant each only its matching capability role. Do not grant either capability role to `PUBLIC`, do not create or rotate passwords in migrations, and do not reuse the API login for the worker service.

## Worker boundary

The dedicated Neon workflow worker:
- requires Supabase project authorization and workspace context;
- uses the Neon private workflow asset registry and the canonical private object-storage bucket;
- verifies uploaded object size, media type, and SHA-256 before marking an asset ready;
- requires an independent successful private object-storage readiness probe before dispatch or worker startup (database asset-registry readiness alone is insufficient);
- reports database schema, asset registry, object storage, Supabase context, quote admission, provider settlement, worker registration, and dispatch gates as separate blockers;
- keeps provider execution disabled until quote admission, credit reservation, and settlement are ready;
- starts independently from the video-generation worker.

Knowledge-search nodes read the authorized Supabase workspace document and use the existing bounded evidence formatter. They do not read the local SQLite workspace.

Audio nodes (`voice.generate`, `audio.speech.generate`, `audio.sound_effect.generate`, and `audio.dubbing.create`) require an explicitly injected, complete governed ElevenLabs adapter. The runtime passes that adapter to both the built-in node executor and a custom executor factory, validates the three required operations at composition time, and reports `audioExecutionReady` plus `audioExecutionBlocker` independently from general workflow dispatch readiness. Audio is an optional capability: its absence does not block unrelated text, knowledge, merge, or private-asset workflows, but an audio node remains fail-closed and makes no provider request without the governed adapter. The adapter itself must own consent, quote/credit and provider-budget reservation, idempotency, private output ingestion, and actual-cost settlement before returning success.

Before a run is enqueued, the Supabase/Neon API now compares every planned node against a runtime-derived capability manifest. Deterministic text/merge/batch nodes are available directly; private asset nodes require both the owner/project asset registry and private object storage; knowledge search requires the authorized Supabase workspace context; audio nodes require the complete governed ElevenLabs adapter; approval nodes are controlled by the durable worker. Canvas node kinds without a registered durable adapter (including image/video generation, transcription, translation, media transforms, timeline render, upscale, quality and export) are rejected with per-node capability diagnostics before a durable run or queue job is created. This preflight is a safety boundary, not a claim that those provider/media capabilities are implemented.

The authenticated `GET /api/workflows/capabilities` endpoint publishes the same live manifest to the workflow canvas. In canonical Supabase/Neon mode, the canvas disables node types whose required runtime adapters are not ready and displays the blocker code as a tooltip. If capability discovery is unavailable, the canvas reports that condition and the server-side run preflight remains authoritative. Local/non-Neon mode is not forced to use the Neon capability list.

### Durable Runway video nodes

The workflow worker can execute the explicitly registered `runway/model-router` adapter only when the immutable workflow financial context contains a matching USD provider reservation and the provider's non-billable preflight estimate is within that reservation. The worker persists a lease-fenced node checkpoint with `submissionState=submitting` before the provider task-creation POST, then persists the provider task ID and bounded submission metadata before polling. The saved Model Router must also have a positive `maxCreditsPerGeneration.video` hard cap mirrored in the admin-pinned `RUNWAY_VIDEO_ROUTER_MAX_CREDITS_PER_GENERATION` setting. The credential-free API readiness probe requires that pinned value; the worker verifies the dry-run's resolved `priceCeiling` matches it, fits the owner's USD reservation at Runway's documented $0.01 per credit, rechecks it on live submission, and enforces it again against realized task credits before settlement. Runway task creation does not accept a provider idempotency key, so a reclaimed node with a persisted task ID resumes polling; a node left in `submitting` without a task ID is held for reconciliation and is never automatically resubmitted. Pending tasks defer the parent workflow job and return the run to `queued` while preserving the checkpoint. Successful completion requires authoritative actual-cost evidence and private ingestion of every output before the node is marked complete. Provider failures or ambiguous submissions do not release the reservation without explicit evidence. Both the non-billable dry run and live task POST carry the same bounded Runway `X-Runway-Tags` set: product, immutable workflow UUID, and hashes of the node and request identities. Raw node labels and customer PII are never sent. The tags are persisted in the submission receipt, checked again during actual-cost reconciliation, and represented by a tag hash in the settlement evidence reference.
If a user cancels while a provider task is already submitting or running, the worker preserves the task receipt and continues lease-fenced polling before settling and completing cancellation. Ambiguous submissions or provider failures are quarantined for reconciliation; the parent reservation is not refunded on an unverified no-charge assumption.

The built-in quote descriptor uses deterministic prompt/reference values from the immutable workflow graph and the exact same request identity as execution. It requires an administrator-attested rate card in server-only `NEON_WORKFLOW_PROVIDER_RATE_CARDS_JSON`; the card must identify the exact `runway/model-router` pair, USD currency, rate-card version, billing unit, source type/status, source reference, optional HTTPS source URL (required for public provider-pricing cards), source-check timestamp, SHA-256 source fingerprint, effective dates and verified integer minor-unit pricing dimensions (at minimum `videoSecondMinor`, with optional `requestUnitMinor`). The estimator rejects stale, ineffective, unverified or mismatched cards. No default prices are embedded. Set `NEON_WORKFLOW_VIDEO_ADAPTER_RELEASE_READY=true` in the authenticated API only after the dedicated worker's Runway adapter, private ingestion, quote and settlement gates have been verified; the API performs a credential-free configuration probe and does not construct provider clients or submit provider tasks. Provider credentials remain in the dedicated worker.

#### Operator release gate

The workflow video capability remains disabled unless all of the following are independently satisfied: the isolated staging runtime and canonical private Neon bucket are ready; `CLOUD_VIDEO_WORKER_ENABLED`, `VIDEO_GATEWAY_ENABLED`, and `VIDEO_GATEWAY_ALLOW_REMOTE` are explicitly enabled; `RUNWAY_MODEL_ROUTER_ENABLED` and `RUNWAY_VIDEO_ALLOW_REMOTE` are enabled with a validated router config and output-host allowlist; the dedicated worker has `NEON_WORKFLOW_WORKER_ENABLED=true`; `NEON_WORKFLOW_WORKER_RELEASE_READY=true` is published only after the worker startup/readiness check passes; `NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED=true` is enabled; and the exact Runway Model Router rate card is loaded and passes the financial quote estimator. Only then should the API-side `NEON_WORKFLOW_VIDEO_ADAPTER_RELEASE_READY=true` be set. These are deployment gates, not values this PR changes. Never copy provider secrets into the authenticated API service or chat.

## Release gates

Keep these flags false until staging acceptance is complete:

- `CLOUD_WORKFLOWS_POSTGRES_ENABLED`
- `NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED`
- `NEON_WORKFLOW_WORKER_ENABLED`

The workflow asset upload API also requires verified private-storage CORS and conditional-write behavior. Do not enable remote provider spending until provider cost estimation, customer credit reservation, idempotency, settlement, and failure recovery have passed the release gate.

## Migrations and verification

Migrations `0015`–`0020` are source-controlled Neon migrations. CI applies them only to a disposable PostgreSQL 17 service after the existing Neon migrations `0001`–`0009`, then runs the real-PostgreSQL execution contract script. No hosted staging or production database is modified by CI.

Run:

```sh
npm run verify:neon-workflow-execution
npm run verify:neon-postgres
```


### OTIO conform approval consumption

An approval is not consumed through the standalone approval endpoint. The only valid consumption boundary is the same PostgreSQL transaction that appends the immutable conform revision, records the audit event, and binds the approved action set to the saved OTIO checksum. The legacy `/consume` route returns `409 OTIO_APPROVAL_REQUIRES_ATOMIC_APPLY`; unused approvals may still be revoked. A replay is successful only when the matching revision already exists with the same approval, plan fingerprint, idempotency key and checksum. The revision store rejects reuse of an approval under a different idempotency key, even when the OTIO snapshot is byte-identical. Plan fingerprints use canonical JSON with recursively sorted object keys, so equivalent plans do not conflict merely because their serialization key order differs. Approval idempotency is also bound to the original series and season scope; the same key cannot be replayed against a different production scope.
