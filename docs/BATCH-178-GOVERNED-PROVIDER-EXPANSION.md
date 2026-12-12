# Batch 178 — Governed provider and creative-production expansion

**Status:** Specification and dependency boundary recorded. Provider execution is not enabled by this document.

**Tracking:** GitHub issue #944.

## Integration principle

Batch 178 extends the existing provider registry, durable cloud worker, quote/approval/reservation/settlement path, Neon/PostgreSQL financial ledger, creative artifact model, timeline, provenance and rights controls. It must not create parallel registries, queues, credit wallets, payment adapters or asset stores.

A model being listed in the UI is not evidence that it is executable. Every provider/model/operation must have a server-owned capability contract, request validator, quote estimator, adapter, output ingester and tests before it can be marked ready.

## Workstream boundaries

| Priority | Workstream | Integration boundary | Release state |
|---|---|---|---|
| P0 | Replicate multi-model | Pinned allowlisted model versions, validated input schemas, async predictions, signed webhook/poll reconciliation, private output ingestion | Disabled pending adapter and acceptance tests |
| P0 | ElevenLabs audio | Separate TTS, sound-effects, transcription and dubbing operations; consent-bound voices; character/source-duration metering | Disabled pending adapter and acceptance tests |
| P0 | Unified cost and credits | Extend existing quote, rate-card, financial reservation, credit reservation and settlement services | No new ledger; fail closed on unknown/stale pricing |
| P1 | Google Veo 3.1 | Stable model IDs, long-running operation lifecycle, regional/capability validation, private output handoff | Disabled; no GCP resources provisioned |
| P1 | HeyGen avatars | Typed avatar and translation operations, scoped keys, consent, duration pricing, concurrency/backoff | Disabled pending adapter and acceptance tests |
| P1 | Vector/graphics | Editable SVG/layered artifacts, sanitizer, bounded rendering, font/image dependency manifest, export and provenance | No unsafe SVG execution |
| P1 | Localization | Transcript, glossary, translation, voice/dubbing, subtitle timing, localized graphics, review and per-locale retry graph | Original assets preserved |
| P2 | Creative Director/model routing | Extend existing Creative DNA/Director with capability-aware, explainable, evidence-based routing | Human approval remains mandatory |

## Shared execution contract

1. Authenticate and authorize the user against the exact project and tenant.
2. Validate operation, model, input schema, source asset ownership, rights and consent.
3. Create a short-lived quote bound to the canonical request hash, provider/model/operation, model version, pricing source/version, dimensions, limits and estimated provider cost.
4. Require explicit approval bound to the quote, user, project, request hash and expiry.
5. Atomically reserve customer credits and provider budget using the existing financial services.
6. Enqueue through the existing durable queue; provider submission is impossible before successful reservation.
7. Persist provider task identity and reconcile callbacks/polling idempotently.
8. Ingest outputs into private storage, verify checksums and ownership, and return internal asset IDs only.
9. Settle against verified actual usage/invoice evidence. Estimates and reservations are never actual spend.
10. Release/refund unused reservations idempotently; route ambiguous charges to reconciliation rather than blind retry.

## Cost model requirements

Normalize provider-specific units without flattening them into a false universal rate:

- Video: generated seconds, resolution, audio mode, output count, reference inputs and provider-specific duration rules.
- Speech: input characters, selected model/voice, generated audio duration where billed.
- Dubbing/transcription/audio processing: source audio seconds/minutes, mode, language and output options.
- Avatar: engine, avatar class, actual generated duration, translation/lip-sync mode and concurrency.
- Graphics: model/API usage where billable plus platform render/storage/egress costs.
- Localization: each locale and each independently billable stage.

Rate cards require source URL, retrieval timestamp, currency, effective period, endpoint/model identity and confidence. FX evidence and margin policy must be versioned. Unknown, stale, ambiguous or incomplete cost inputs block execution.

## Provider-specific implementation notes

### Replicate
Use the official async prediction lifecycle. Community model versions must be pinned; never accept arbitrary model identifiers from the browser. Provider outputs may be short-lived, so webhook/poll completion must hand files to private storage promptly. Authenticate webhooks and tolerate duplicates and out-of-order delivery.

### ElevenLabs
Keep TTS, sound effects, transcription and dubbing as distinct operations with distinct metering. Voice cloning/conversion requires recorded consent and scope checks. Dubbing language support and prices vary by operation/model; do not assume one universal language list or rate.

### Google Veo
Prefer current stable Veo 3.1 model IDs; preview/Lite models require a separate explicit capability state. Long-running operations, region support, resolution, duration, output count and storage handoff must be validated. Gemini API and Vertex/Agent Platform prices/endpoints must not be conflated. No project, bucket, service account, quota or billing provisioning is authorized.

### HeyGen
Use scoped API keys and typed avatar/translation endpoints. Track engine, avatar type, actual seconds, translation mode and API concurrency. API credits are separate from HeyGen's regular subscription plans. Do not market upscaled API output as native 4K.

### Graphics
Store editable vector/layered source documents as first-class versioned creative artifacts. Sanitize SVG, disallow script/event handlers/external resource fetches, bound path/element counts and render in a constrained environment. Preserve fonts, linked images, brand tokens and provenance.

### Localization
Use a per-locale durable graph with independently retryable stages. Preserve source media, transcript revisions, glossary versions, voice mapping, subtitle timing, translation confidence and human approval. A failed locale must not restart or recharge successful locales.

### Creative Director
Routing is advisory until a billable action is approved. Use server-verified capability, rights, consent, policy, cost, latency, reliability and region constraints. No autonomous paid fallback or hidden model substitution.

## Required verification

- Provider contract tests with mocked transport only; no live provider spend in CI.
- Disposable PostgreSQL tests for tenant isolation, quote binding, atomic reservations, idempotency, immutable ledger and replay rejection.
- Fault tests for duplicate/reordered callbacks, timeouts, cancellation, rate limits, provider 5xx, worker restart and ambiguous submission.
- Private output ingestion tests for ownership, checksum, retention and provider URL/credential redaction.
- Cost tests proving no provider request before approved quote and both reservations; estimate-only data cannot settle actual charges.
- Graphics tests for hostile SVG payloads, external references, script/event handlers, complexity limits and deterministic export.
- Localization tests for glossary consistency, timing drift, per-locale partial retry and human review.
- End-to-end staging evidence for generation, speech/dubbing, avatar, editable graphics, multi-locale output, review, timeline assembly and final export.

## Explicit non-goals and rollout gates

- No production database migration or deployment.
- No paid infrastructure provisioning or resource creation.
- No provider credential creation or secret transfer through chat.
- No live provider calls or paid generation during CI.
- No production checkout/billing activation.
- No enabling provider adapters until credentials, verified pricing, capability tests, isolated staging acceptance, recovery and financial reconciliation pass.
- No change to shared Supabase, Render, Neon, Cloudflare or other platform resources.

## Public API/pricing references reviewed (30 November 2026)

- Replicate prediction creation: https://replicate.com/docs/topics/predictions/create-a-prediction
- Replicate webhooks: https://replicate.com/docs/topics/webhooks/
- ElevenLabs API overview: https://elevenlabs.io/docs/overview/intro/
- ElevenLabs API pricing: https://elevenlabs.io/pricing/api
- Google Veo 3.1 model documentation: https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/veo/3-1-generate
- Google video generation API: https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/video/generate-videos-from-text
- Google Gemini API pricing: https://ai.google.dev/gemini-api/docs/pricing
- HeyGen API pricing: https://help.heygen.com/en/articles/10060327-heygen-api-pricing-credits-explained

Prices are provider-side list rates and are not customer credit prices. They can change and may vary by endpoint, plan, currency, region, model and contract. Re-fetch and pin current pricing evidence in each rate-card update before enabling execution.
