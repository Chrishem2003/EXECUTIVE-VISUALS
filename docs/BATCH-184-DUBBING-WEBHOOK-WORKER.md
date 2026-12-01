# Batch 184 — Dubbing v2 webhook inbox and worker orchestration

## What this batch adds

- Verifies the ElevenLabs-Signature HMAC-SHA256 signature against the exact raw request bytes.
- Rejects stale signatures outside a 30-minute window, malformed event payloads, unsupported event types and bodies larger than 256 KiB.
- Accepts only four Dubbing v2 event types: dubbing_project_ready, dubbing_project_failed, dubbing_language_completed, and dubbing_language_failed.
- Discards provider output URLs at ingress. The worker re-fetches authoritative project/language state through the authenticated adapter and downloads outputs only through the private completion path.
- Adds an idempotent Neon webhook inbox keyed by the SHA-256 hash of the exact event body.
- Adds FOR UPDATE SKIP LOCKED worker claims with unique lease tokens, bounded attempts, retry backoff and lease-fenced acknowledgement.
- Adds an event-first worker, periodic reconciliation fallback for missed webhook deliveries, an opt-in supervisor and an explicit runtime composition root.
- Mounts the signed API webhook endpoint and adds an optional Neon worker-registry injection point so a fully configured ElevenLabs adapter can be passed into the existing Neon workflow executor; no adapter is auto-created or enabled.
- Adds optional workspace webhook subscriptions to new Dubbing v2 projects through ELEVENLABS_DUBBING_WEBHOOK_IDS (maximum three pre-created webhook IDs).

## Official API behavior

The Dubbing v2 project API accepts up to three existing workspace webhook IDs. It emits:
- dubbing_project_ready / dubbing_project_failed for project preparation.
- dubbing_language_completed / dubbing_language_failed for each target language.
- Completion events include temporary output URLs; the platform intentionally ignores those URLs and performs an authenticated status read before private ingestion.

Official references:
- https://elevenlabs.io/docs/api-reference/dubbing/create-project
- https://elevenlabs.io/docs/api-reference/dubbing/get-project
- https://elevenlabs.io/docs/api-reference/dubbing/language-targets/create-language-target
- https://elevenlabs.io/docs/eleven-api/resources/webhooks
- https://elevenlabs.io/docs/api-reference/webhooks/create

## Runtime composition contract

createElevenLabsDubbingRuntime composes:
- the governed ElevenLabs audio adapter from Batch 181–183;
- the event-first completion worker;
- the opt-in worker supervisor.

The host must provide:
- a Neon worker-role pg pool with the Batch 180 worker-only RPC grants and Batch 178 provider-audio table grants; createElevenLabsDubbingRuntime can construct and compose both the event inbox and tenant-scoped task repository from that pool;
- a separate Neon API-role pg pool for the public callback route's enqueue-only event repository; do not expose the worker pool to the public API;
- the included Neon tenant-scoped task repository with provider-ID lookup, submission journaling, atomic completion claims, project/task state updates and fenced reconciliation leases;
- the existing financial quote/reservation/settlement services;
- private source authorization and private output ingestion;
- a publicly reachable HTTPS callback route using handleElevenLabsDubbingWebhookRequest.

The raw-body HTTP adapter must run before any JSON body parser. It returns HTTP 200 only after the event inbox confirms durable insertion or duplicate receipt. The callback secret is injected at runtime and is never stored in this repository. The API pool is separate from the worker-role pool; the public route can enqueue events but cannot claim or process them.

## Configuration and activation

- ELEVENLABS_DUBBING_WEBHOOK_IDS: comma-separated IDs of up to three already-created ElevenLabs workspace webhooks. The provider rejects unknown/disabled IDs. No webhook is created automatically.
- ELEVENLABS_DUBBING_WEBHOOK_DATABASE_URL: pooled Neon URL using the dedicated executive_visuals_api_login role; used only by the API to enqueue signed event receipts.
- ELEVENLABS_DUBBING_WEBHOOK_SECRET: signing secret stored in the deployment secret manager. The API route remains fail-closed (503) until both this and the API database URL are present.
- The webhook signing secret must be stored in the deployment's secret manager and passed to createElevenLabsDubbingWebhookHandler.
- ELEVENLABS_AUDIO_ENABLED=true and ELEVENLABS_AUDIO_ALLOW_REMOTE=true remain explicit runtime gates. They are not enabled by this batch.
- Neon migration 0017_elevenlabs_dubbing_webhook_worker.sql is additive but is not applied by CI or by this PR.
- The worker supervisor is opt-in. Importing modules does not start timers or contact ElevenLabs. The existing Neon workflow worker accepts a fully governed audio adapter when explicitly injected through its provider registry; the default registry still returns no audio adapter.

## Financial and recovery rules

- Project creation retains its prepaid first-language charge; additional languages and regeneration remain separately quoted and reserved.
- A language completion event is only a signal. The worker verifies provider status, atomically claims completion, privately ingests lossless audio and settles the exact operation/reservation already stored on the task.
- Duplicate events are acknowledged once by the unique event hash; duplicate processing cannot bypass the task's atomic completion claim.
- A provider failure is marked reconciliation_required. No automatic refund or reservation release is performed while provider charges remain uncertain.
- Missed webhook events are recovered by runReconciliationCycle; it checks authoritative provider state and reuses the same completion claim/settlement path.
- A stale worker cannot acknowledge an event after its lease has expired because finish/retry RPCs require the original lease token.

## Verification and remaining integration work

This PR adds focused unit tests for signature validation, raw-body handling, event deduplication, Neon RPC mapping, worker processing, retry behavior, private completion delegation, polling reconciliation and supervisor lifecycle.

The raw-body API route is now mounted but remains disabled until its two environment variables are configured. The worker supervisor is still a separately opt-in process. Before enabling end-to-end execution, the hosting runtime must:
1. apply and verify the Neon migration on the isolated staging branch;
2. supply the tenant-scoped task repository and financial/private-storage dependencies;
3. configure the already-mounted raw-body callback route at /api/webhooks/elevenlabs/dubbing with the API-role Neon URL and webhook signing secret;
4. send an ElevenLabs test event and verify the delivery receipt;
5. run an end-to-end paid-generation test with an explicitly approved low spend cap;
6. prove private asset publication, duplicate-event handling, missed-event recovery and exact credit/provider-cost settlement.

No secret, live webhook, provider request, migration, infrastructure change, paid worker or production deployment was enabled by this batch.
