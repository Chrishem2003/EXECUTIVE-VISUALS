# Batch 433 — governed Replicate video workflow provider

## Implementation
- Adds Replicate as an opt-in provider in the dedicated Neon staging worker registry.
- Requires an exact model slug, pinned 64-character model version, server-side API token, explicit remote-execution gate and bounded output-host allowlist.
- Builds text-to-video requests from immutable graph inputs; raw URLs, data URLs, private image/video references and provider-controlled version/webhook fields are rejected. Reference-media support remains disabled until a project-scoped resolver is integrated.
- Adds exact-model USD render-time rate-card quoting and immutable quote snapshot binding.
- Uses Replicate task-reported prediction runtime for actual-cost settlement and the existing private output ingestor for media publication.
- Persists the provider task receipt through the existing durable workflow checkpoint path; reclaimed workers poll the same task instead of resubmitting.

## Acceptance
- Provider composition makes no network requests.
- Missing gates, missing rate cards, invalid versions, untrusted output hosts and missing usage evidence fail closed.
- Estimate and actual settlement use the same immutable render-time rate-card snapshot.

## Safety
All Replicate environment gates default to disabled. No provider request, credential, live generation, hosted migration, production deployment or paid infrastructure change is performed by this batch.

Exact-head quality, PostgreSQL and provider workflow checks must pass before this batch is merged into the Batch 431 integration candidate.

The consolidated Batch 431/433 candidate is reviewed against the canonical Batch 379 feature branch; exact-head CI and PostgreSQL acceptance are required before merge.

Temporary CI validation is performed through the dedicated `ci/batch-433-validation` base branch; only the canonical Batch 431/433 PR is eligible for merging.
