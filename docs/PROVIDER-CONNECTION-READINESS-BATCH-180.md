# Provider connection readiness — Batch 180

## Scope and safety

This batch extends the existing provider marketplace and durable worker. It does not create provider accounts, copy secrets, submit live generation requests, enable paid execution, provision infrastructure, apply migrations or change production.

A provider is considered selectable only when the server catalog reports it ready and its exact model has execution verification. A configured credential alone is not sufficient.

## Existing integration families

| Provider | Modality | Integration state | Evidence boundary |
|---|---|---|---|
| Runway | Video | Existing direct and Model Router worker integrations | Exact model allowlist, worker gates, task-cost receipt, private output ingestion |
| fal.ai | Image/video | Existing gateway and durable video adapter | Exact endpoint, billing usage resolver and private output ingestion |
| Luma Ray 3.2 | Video | Existing adapter and source-file lifecycle | Luma file schema, source resolver, USD/credit conversion and task-cost settlement |
| Google Gemini | Image | Existing image gateway | Exact image model, API key and image remote gate |
| Google Omni | Video/multimodal | Separate gated integration | Verified Google connection, approval, private-input/output and retention controls |
| Local FFmpeg/FFprobe | Media | Existing local media pipeline | Worker binaries and operation-specific tests |

## Newly composed direct video adapters

The durable cloud video worker now composes these optional adapters when their two explicit provider flags are enabled:

- Replicate: `REPLICATE_VIDEO_ENABLED`, `REPLICATE_VIDEO_ALLOW_REMOTE`, exact `REPLICATE_VIDEO_MODEL`, pinned 64-character `REPLICATE_VIDEO_VERSION`, `REPLICATE_API_TOKEN`, output-host allowlist and injected authoritative `resolveReplicateActualCost`.
- Google Veo: `GOOGLE_VEO_VIDEO_ENABLED`, `GOOGLE_VEO_VIDEO_ALLOW_REMOTE`, project/region, private `GOOGLE_VEO_OUTPUT_GCS_URI`, workload-identity access-token resolver, GCS output resolver, exact cost resolver and output-host allowlist.
- HeyGen: `HEYGEN_VIDEO_ENABLED`, `HEYGEN_VIDEO_ALLOW_REMOTE`, API key, exact avatar model, output-host allowlist, duration/engine cost resolver and project-scoped avatar/voice consent verifier.

The composition constructors do not contact providers. Actual requests remain subject to the existing durable queue, quote, approval, provider-budget reservation, customer-credit reservation, task reconciliation, private ingestion and settlement controls.

The user-facing catalog requires all of the following before any of these three providers can become selectable:
- both provider-specific enable/remote flags and the global remote/worker gates;
- exact credentials and model configuration;
- current source-backed rate-card readiness;
- private output-ingestion readiness;
- an explicit provider-specific staging acceptance marker, set only after real isolated staging acceptance has been completed.

Acceptance markers:
- `REPLICATE_VIDEO_STAGING_ACCEPTED=true`
- `GOOGLE_VEO_VIDEO_STAGING_ACCEPTED=true`
- `HEYGEN_VIDEO_STAGING_ACCEPTED=true`

Do not set these markers merely to make a card appear ready. They represent completed operator acceptance evidence.

## Audio and discovery-only providers

ElevenLabs has a governed adapter for speech generation, sound effects and dubbing, plus Batch 178 durable audio-submission persistence. It is not yet composed into authenticated application routes with the complete financial reservation, private audio storage and settlement dependencies. Therefore it is deliberately not advertised as selectable yet.

The new `server/tests/elevenlabs-audio-adapter.test.mjs` acceptance suite covers speech and sound-effect flows, exact rate-card fail-closed behavior, verified voice consent, pre-submission credit/provider reservation, private ingestion, actual-cost settlement, and reconciliation behavior when ingestion fails. These are mocked contract tests, not live generation acceptance. The authenticated application routes and durable Neon audio journal still need to be composed before this provider can become selectable.

Other directory entries such as MiniMax, Wan, xAI, Pika, PixVerse, Stability AI, Black Forest Labs, Ideogram, Recraft, Adobe Firefly, Leonardo, Bria, Cartesia, Deepgram, AssemblyAI, Synthesia, D-ID and Scenario remain discovery-only until their exact adapters, schemas, cost resolvers, consent/rights controls, private output paths and tests are integrated.

## Verification added

- Fail-closed registration tests for partial provider flags and missing governance dependencies.
- Side-effect-free construction tests for Replicate, direct Veo and HeyGen.
- Provider registry tests for credential redaction and staging acceptance requirements.
- Marketplace tests proving exact provider records are selectable only when their model readiness is verified.

No live provider spend is part of CI.


## Canonical staging Neon persistence probe

`server/neon-staging-readiness-probe.mjs` provides an API-process-only readiness probe for the canonical Neon staging branch. It checks the pooled PostgreSQL API role, durable queue, financial ledger/readiness RPCs, atomic video enqueue, Batch 178 audio/localization/vector repositories, forced tenant RLS and private Neon Object Storage. It does not enable video approvals, provider submissions, credit reservations or a worker.

For the existing Render staging web service, configure the non-secret identity values as follows:

| Variable | Staging value |
|---|---|
| `NEON_STAGING_BRANCH_NAME` | `staging` |
| `NEON_STAGING_PROJECT_ID` | `hidden-boat-85273783` |
| `NEON_STAGING_BRANCH_ID` | `br-rapid-cherry-bemy096c` |
| `NEON_STAGING_ENDPOINT_ID` | `ep-floral-bird-bew4kq75` |
| `NEON_STAGING_DATABASE_NAME` | `executive_visuals` |
| `NEON_STORAGE_ENDPOINT` | `https://br-rapid-cherry-bemy096c.storage.c-9.us-east-2.aws.neon.tech` |
| `NEON_STORAGE_REGION` | `us-east-2` |
| `NEON_STORAGE_BUCKET` | `executive-visuals-media` |
| `NEON_POSTGRES_POOL_MAX` | `3` |

The secrets `NEON_DATABASE_URL`, `NEON_STORAGE_ACCESS_KEY_ID` and `NEON_STORAGE_SECRET_ACCESS_KEY` must be stored in Render's protected environment settings, never committed. `NEON_DATABASE_URL` must use the pooled endpoint and the dedicated `executive_visuals_api_login` role. Keep `NEON_STAGING_RUNTIME_ENABLED` and `NEON_STAGING_RUNTIME_PROBE_ENABLED` false until those secrets are installed. The probe is read-only with respect to customer workflows; it opens no jobs and consumes no credits.

The probe deliberately leaves `NEON_STAGING_APPLICATION_DISPATCH_ENABLED`, `NEON_STAGING_WORKER_PROCESS_ENABLED`, `NEON_STAGING_WORKER_IN_PROCESS_ENABLED` and `NEON_STAGING_WORKER_RELEASE_READY` disabled. A separate worker must use the dedicated `executive_visuals_worker_login` role and its own scoped object-storage credential. Do not release paid generation until exact provider credentials, cost resolvers, customer-credit conversion policy and private-output acceptance tests are verified.
