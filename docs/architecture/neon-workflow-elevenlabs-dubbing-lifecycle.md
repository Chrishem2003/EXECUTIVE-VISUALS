# Batch 392 — ElevenLabs dubbing lifecycle and recovery

The workflow adapter exposes a lease-fenced completion lifecycle through the
optional `dubbingLifecycleOptions` property inside
`workflowAudioAdapterOptions`. It is deliberately separate from project
creation: creating a dubbing project returns a queued provider receipt, not a
completed asset.

## Provider lifecycle

1. Create the project with the already-approved, journaled workflow operation.
   Include `target_language` so the provider creates the first language target
   and returns its provider-issued `lang_...` ID.
2. Track project states `queued`, `preparing`, `ready`, and `failed`.
3. Track language states `queued`, `processing`, `completed`, `stale`,
   and `failed`.
4. Only when the project is ready and the language is completed may the worker
   download `outputs.lossless_audio` and optional WebVTT subtitles.
5. Signed URLs are fetched server-side, restricted to HTTPS Google Cloud
   Storage, with redirects disabled, bounded response sizes and signature
   validation. They are never returned to the client or persisted as durable
   asset references.
6. Outputs are ingested into tenant-private storage, checkpointed against the
   completion lease, and settled against authoritative provider-cost evidence.
7. Completed tasks replay their private asset receipt. Ambiguous failures remain
   in reconciliation rather than triggering another provider generation.

## Required durable callbacks

The `dubbingLifecycleOptions` object requires:

- `getDubbingTask`: owner/project-scoped task lookup including the original
  reservation, approved maximum, provider IDs and request hash.
- `claimDubbingCompletion`: atomic lease claim returning a UUID claim token.
- `renewDubbingLease`: claim-token-fenced lease renewal.
- `checkpointDubbingOutput`: durable checkpoint for audio and subtitle assets.
- `markDubbingState`: lease-fenced state transition.
- `publishDubbingAudio`: private audio asset ingestion with idempotency key.
- `publishDubbingSubtitles`: private WebVTT ingestion when subtitles exist.
- `resolveActualCost`: authoritative USD cost evidence within the approved cap.
- `settleOperation`: idempotent customer-credit and provider-cost settlement.

If a provider project or language fails, the task is marked
`reconciliation_required`. The code does not assume that a provider failure
means a refund is due; financial holds must be reconciled against provider
evidence.

## Staging and spending controls

Keep `ELEVENLABS_ENABLED` and `ELEVENLABS_ALLOW_REMOTE` disabled until the
staging service has the required callback composition, rate cards, reservation
and settlement evidence, private audio/subtitle storage, and webhook or
reconciliation worker readiness. Do not store API keys in workflow node JSON.
Do not enable provider spending merely to make a health check pass.

## Official provider contract

The Dubbing API uses a project lifecycle and one or more language targets.
Project creation can incur the minimum one-language charge before output exists.
The API recommends webhooks for lifecycle events; signed output URLs are
temporary and should be downloaded and stored privately.
