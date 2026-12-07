# Batch 433 — governed Replicate video workflow provider

## Implementation
- Adds Replicate as an opt-in provider in the dedicated Neon staging worker registry.
- Requires an exact model slug, pinned 64-character model version, server-side API token, explicit remote-execution gate and bounded output-host allowlist.
- Builds Replicate workflow requests from immutable graph inputs; raw URLs, data URLs and provider-controlled version/webhook fields are rejected.
- Adds exact-model USD render-time rate-card quoting and immutable quote snapshot binding.
- Uses Replicate task-reported prediction runtime for actual-cost settlement and the existing private output ingestor for media publication.
- Persists the provider task receipt through the existing durable workflow checkpoint path; reclaimed workers poll the same task instead of resubmitting.

## Acceptance
- Provider composition makes no network requests.
- Missing gates, missing rate cards, invalid versions, untrusted output hosts and missing usage evidence fail closed.
- Estimate and actual settlement use the same immutable render-time rate-card snapshot.

## Safety
All Replicate environment gates default to disabled. No provider request, credential, live generation, hosted migration, production deployment or paid infrastructure change is performed by this batch.
