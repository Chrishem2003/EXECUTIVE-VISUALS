# Multi-provider creative marketplace

## Product behavior

The provider directory is a discovery and readiness surface, not a promise that every listed provider is already connected. The Engines workspace shows the catalog breadth, current selectable integrations, connected modalities and model evidence. The Video Studio model selector labels every model with its actual provider.

Only exact models with a configured server-side adapter and execution verification are selectable. The existing job lifecycle still requires provider-specific cost reconciliation, a current quote, project-owner approval, durable queue processing and private output ingestion before paid work can run. Directory requests never contact providers and never return credential values.

## Currently integrated adapter families

| Integration | Modality | Configuration | Notes |
| --- | --- | --- | --- |
| Runway Dev | Video | `RUNWAY_API_KEY` or `RUNWAYML_API_SECRET`, exact `RUNWAY_VIDEO_MODEL` / `RUNWAY_VIDEO_MODELS` or Model Router configuration | The current direct adapter profiles include Gen-4.5, Seedance 2.5, Kling 4 / 4 Flash / 3.0 variants and Gemini Omni Flash 1.2. Only exact allowlisted models are selectable. |
| fal.ai | Video and image | `FAL_KEY`, exact `FAL_VIDEO_MODEL` and/or `FAL_IMAGE_MODEL`; optional `FAL_BILLING_KEY` | One exact FAL video endpoint is registered per worker configuration. The FAL queue adapter and task billing resolver are shared with private output ingestion. |
| Luma Labs | Video | `LUMA_AGENTS_API_KEY`, `LUMA_USD_PER_CREDIT`, private provider-file schema and storage readiness | Ray 3.2 generation and supported source operations are gated on the Luma file lifecycle and cost resolver. |
| Google Gemini | Image | `GEMINI_API_KEY`, `GEMINI_IMAGE_MODEL` | Gemini image models are exposed only through the configured image gateway and remote-execution gates. Gemini Omni video through Runway is a separate routed model, not implied by an image key. |
| Local media | Media processing | FFmpeg and FFprobe installed on the worker | Local probing, transcoding, proxies, timeline rendering and other supported operations do not imply external AI generation. |

## Side-by-side video providers

The API preserves `VIDEO_GATEWAY_PROVIDER` as the default provider for backwards compatibility. When the default is Runway and FAL credentials/model are also configured, the API exposes a separate FAL video record. When the default is FAL and Runway credentials/model allowlist are also configured, it exposes a separate Runway record.

Both records still require:
- `VIDEO_GATEWAY_ENABLED=true`
- `VIDEO_GATEWAY_ALLOW_REMOTE=true`
- `CLOUD_VIDEO_WORKER_ENABLED=true`
- Runway additionally requires `RUNWAY_VIDEO_ALLOW_REMOTE=true`, `CLOUD_WORKER_ENABLED=true`, exact model allowlisting, task cost reconciliation and an output-host allowlist.
- FAL must have a configured exact endpoint and its billing resolver must be able to reconcile actual task usage.
- The worker must be released for the target staging environment; provider catalog readiness alone does not release the worker.

Do not enable remote flags until current provider pricing, data handling, customer cost limits and private-output acceptance have been reviewed.

## Directory targets

The directory also tracks Replicate, OpenAI, direct Google Veo, MiniMax, Alibaba Wan, xAI, Pika, PixVerse, Higgsfield, Stability AI, Black Forest Labs, Ideogram, Recraft, Adobe Firefly, Leonardo, Bria, ElevenLabs, Cartesia, Deepgram, AssemblyAI, HeyGen, Synthesia, D-ID and Scenario.

These are discovery targets only until an exact adapter, credentials, model schema, current cost resolver, policy gates, tests and private-output handling have been implemented. A provider card marked `adapter_not_integrated` is intentionally not selectable.

## Image provider selection

`IMAGE_GATEWAY_PROVIDER` selects one image adapter at a time: `openai-compatible`, `fal` or `gemini`. The current image API does not yet provide simultaneous direct OpenAI, FAL and Gemini image routes in one workspace. Add per-provider adapters and cost schedules before expanding that selector.

## Security and economics

- Provider credentials stay server-side and are never returned by `/api/providers`.
- Provider discovery is read-only and does not submit requests.
- Exact model IDs are used; fuzzy model-name routing is not allowed.
- Every paid generation must have a current provider-cost estimate, customer spend ceiling, approval, idempotency key and post-job actual-cost reconciliation.
- Provider outputs must pass media validation and be ingested into private owner/project-scoped storage.
- Unintegrated models fail closed; no silent provider fallback is allowed.
