# Batch 178 — governed creative provider expansion

This batch adds the first integration slice for Replicate, ElevenLabs, Google Veo 3.1 and HeyGen, plus shared provider operation pricing, a recommendation API, and SVG sanitization.

## Safety defaults

All remote providers remain disabled by default. Do not enable a provider until its API credentials, exact model profile, output host allowlist, source-backed pricing record, private output ingestion and actual-cost reconciliation are configured and accepted in isolated staging.

No provider call is made by the provider catalog or quote endpoints. A quote is informational and is never a settlement receipt. Paid execution still requires the existing approval and durable worker submission ledger.

## Server-side pricing records

Set `PROVIDER_OPERATION_RATE_CARDS_JSON` to a server-only JSON array. Each record is an exact provider/model/operation/unit price card:

```json
[
  {
    "provider": "heygen",
    "model": "avatar-v3",
    "operation": "video.generate",
    "currency": "USD",
    "sourceUrl": "https://www.heygen.com/pricing",
    "version": "verified-card-2026-11",
    "observedAt": "2026-11-01T00:00:00Z",
    "expiresAt": "2026-12-01T00:00:00Z",
    "unit": "seconds",
    "amountPerUnit": 0.08,
    "minimumAmount": 0,
    "marginFloor": 0.25
  }
]
```

Use provider-published rates for the exact model and billing unit. Do not copy this example rate as a real price. Expired, future-dated, missing, mismatched or untrusted records fail closed. Customer margin and credit conversion are separate commercial settings. `NEON_CUSTOMER_CREDITS_PER_USD` remains unset until the owner approves the conversion.

Authenticated API:

- `POST /api/provider-operation-quote` — body: `{provider, model, operation, quantity, unit, marginMarkup}`. Reads only server-owned rate cards, audits the request, and always returns `executionStarted:false` and `settlementAllowed:false`.
- `POST /api/creative/model-recommendations` — body: `{request}`. Uses only server-owned `CREATIVE_MODEL_EVIDENCE_JSON` provider and benchmark evidence. Returns recommendations only; it never dispatches a paid job.

## Replicate multi-model setup

Set `REPLICATE_VIDEO_MODELS_JSON` to 1–30 pinned profiles:

```json
[
  {"model":"owner/video-model-a","version":"64-character-version-hash"},
  {"model":"owner/video-model-b","version":"64-character-version-hash"}
]
```

Use the exact 64-character version hash from the model version page. Configure `REPLICATE_API_TOKEN`, `REPLICATE_OUTPUT_HOSTS`, and both provider and shared video execution gates. Each profile must have its own exact `replicate / model / video.generate` pricing record. Outputs are short-lived at the provider; worker ingestion must persist them to private storage before the provider retention window expires.

## Provider gates and dependencies

### Replicate
- `REPLICATE_VIDEO_ENABLED=true`
- `REPLICATE_VIDEO_ALLOW_REMOTE=true`
- `VIDEO_GATEWAY_ENABLED=true`
- `VIDEO_GATEWAY_ALLOW_REMOTE=true`
- Exact pinned model/version profiles and pricing cards
- Private output host allowlist and actual usage reconciliation

### ElevenLabs
- `ELEVENLABS_AUDIO_ENABLED=true`
- `ELEVENLABS_AUDIO_ALLOW_REMOTE=true`
- `ELEVENLABS_API_KEY`
- `ELEVENLABS_RATE_CARD_VERSION`, `ELEVENLABS_RATE_CARD_SOURCE`
- Adapter callbacks for approval/reservation, settlement, voice consent, source-asset authorization, private audio ingestion, a pre-submission durable dubbing journal and durable task persistence
- Dubbing source metadata must include verified duration; the source download hostname must be allowlisted
- Dubbing project creation is billable. Reserve the first target language before the provider POST; do not release the reservation after an ambiguous or accepted submission

### Google Veo 3.1
- `GOOGLE_VEO_VIDEO_ENABLED=true`
- `GOOGLE_VEO_VIDEO_ALLOW_REMOTE=true`
- `GOOGLE_CLOUD_PROJECT`, `GOOGLE_CLOUD_LOCATION`, stable model ID and a server-owned private `GOOGLE_VEO_OUTPUT_GCS_URI` prefix
- Workload identity token provider, private GCS output prefix and signed output URL resolver, exact current rate card and private ingestion
- Veo operation duration must be present in the provider task result for usage settlement; missing usage is held for reconciliation

### HeyGen
- `HEYGEN_VIDEO_ENABLED=true`
- `HEYGEN_VIDEO_ALLOW_REMOTE=true`
- `HEYGEN_API_KEY`, output hostname allowlist, avatar/voice consent verifier and exact current rate card
- Private video ingestion and provider task usage settlement

The provider-aware worker composes video adapters with the existing durable queue, submission ledger, customer credit ledger and private asset ingestion. Audio generation is deliberately not coerced into the video worker: ElevenLabs requires a separate durable audio-task repository and the callbacks listed above.

## Graphics, localization and Creative Director

- `sanitizeSvg` provides a conservative SVG allowlist boundary. It is a security primitive, not a complete vector editor or persisted vector-artifact workflow.
- `createLocalizationWorkflow` defines per-locale durable stage orchestration and mandatory human review. A durable repository and real stage handlers must be supplied before exposing it as a production workflow.
- `recommendCreativeModels` requires verified model readiness, capability, rights, price and benchmark evidence. No automatic paid fallback or dispatch is allowed. The API returns no qualified model when evidence is missing.

## Staging acceptance checklist

1. Configure only isolated staging secrets; never place secrets in this file or commit them.
2. Verify each provider model profile against its official API model/version and pricing documentation.
3. Verify exact quote, request hash, approval and reservation binding before submission.
4. Test duplicate submission, timeout/unknown outcome, worker lease expiry, poll retries and cancellation races.
5. Verify output ingestion into private tenant-scoped storage and confirm public provider URLs are not returned to clients.
6. Verify actual provider usage and settlement against provider receipts; test over-budget rejection.
7. Verify voice/avatar rights and consent, localization review, graphics sanitizer and project tenant isolation.
8. Require passing CI and isolated staging acceptance before considering merge. No production deployment or paid infrastructure is authorized by this batch.

## Follow-on application persistence slice

The follow-on implementation adds app-owned persistence and authenticated API surfaces for the remaining production workflows:

- `database/neon/migrations/0010_batch_178_audio_localization_vector_artifacts.sql` creates the Neon staging tables for ElevenLabs submission journals, per-locale workflow state/leases and immutable versioned vector artifacts. The migration is source-controlled only; it has not been applied to any database.
- `server/neon-batch178-repositories.mjs` provides PostgreSQL repositories with tenant-scoped reads, idempotent dubbing submission journals, lease-fenced localization stage claims, explicit human review and immutable vector artifact revisions.
- `server/neon-staging-runtime.mjs` exposes these repositories and reports their migration readiness. Production API requests fail closed unless the explicitly enabled Neon staging runtime and Batch 178 migration are ready.
- Authenticated routes: `GET/POST /api/projects/:projectId/vector-artifacts`, `GET/POST /api/projects/:projectId/localization`, `POST /api/projects/:projectId/localization/:locale/approve`, `POST /api/projects/:projectId/localization/:locale/retry`, and `GET /api/audio/dubbing?projectId=...`.
- The ElevenLabs adapter now requires a successful unique durable journal write before it can create a Dubbing v2 project. HeyGen defaults to Avatar IV (`HEYGEN_VIDEO_MODEL=avatar-iv`) while retaining explicit `avatar-v3` compatibility; Avatar IV requires an owned image asset and verified likeness consent. The first target language is passed in the initial project request, avoiding a billable project with no language target.

### Still not release-ready

This slice supplies durable storage and authenticated APIs; it does not claim that all media stages are executable. Localization still needs concrete transcription/translation/subtitle/graphics/export handlers and a worker dispatch endpoint. ElevenLabs still needs the production reservation/credit adapter, voice-consent resolver, private audio ingestor and authenticated generation endpoints for speech and SFX; the dubbing task listing is not a generation endpoint. Vector artifacts are persisted and sanitized, but a full interactive vector editor, asset placement workflow and export pipeline remain. Do not enable remote providers or submit paid generation until those connections and isolated staging tests are complete.


## Batch 178 worker connection update

The isolated Neon staging video-worker registry now composes the direct Replicate adapter with the existing FAL and Runway adapters. Replicate registration requires all of: `REPLICATE_VIDEO_ENABLED=true`, `REPLICATE_VIDEO_ALLOW_REMOTE=true`, a server-only `REPLICATE_API_TOKEN`, an exact `REPLICATE_VIDEO_MODEL`, a pinned 64-character `REPLICATE_VIDEO_VERSION`, an explicit output-host allowlist, and a current exact `replicate/video.generate` USD rate card in `PROVIDER_OPERATION_RATE_CARDS_JSON`. It reuses the owner-scoped source-asset resolver and private Neon output ingestor, and uses task-reported prediction runtime for actual-cost reconciliation.

The same registry now has guarded composition paths for direct Google Veo 3.1 and HeyGen Avatar IV. They deliberately do not register from the CLI worker until the host injects:
- Google Veo: a workload-identity access-token provider and a private GCS signed-output URL resolver. A raw `gs://` path is never handed to the unauthenticated downloader.
- HeyGen: a project-scoped identity/voice consent authorizer. Avatar IV accepts only an owned image asset ID and consent-verified voice/likeness use.

The staging worker process now forwards these resolver dependencies to the provider registry. Their absence is a hard startup/configuration gate, not a fallback to unsafe URLs or unverified identities. All three adapters use exact operation rate cards and the existing private ingestion + Neon financial worker settlement path. Provider execution remains disabled unless the worker, remote gateway and individual provider gates are explicitly enabled.

This connection update does not provision a worker, apply migrations, enable provider gates, create a provider account, or submit a generation request. The default worker command still requires its existing explicit environment and credentials. ElevenLabs speech/SFX/dubbing remains an API-side integration requiring a dedicated audio reservation/settlement contract; the persisted dubbing status API alone is not a generation route.
