# Batch 442 — Replicate catalog and readiness parity

## Implementation
- Exposes the implemented Replicate adapter in the canonical video provider catalog as a configured-model entry.
- Keeps the provider and model disabled and non-selectable until its remote execution gates and release acceptance are explicitly satisfied.
- Documents only the capabilities implemented by the current adapter: text-to-video, no reference media, and bounded provider-reported render-time billing.
- Records the exact requirements: server-configured model slug, pinned immutable model version, verified render-second rate card, output-host allowlist and private output ingestion.
- Fixes single-provider readiness reporting so Replicate reports the same verified rate-card/task-runtime billing contract as its per-provider readiness record.

## Acceptance
- Catalog lookup returns the Replicate configured-model entry.
- Catalog metadata accurately marks image/video references unsupported until an owner-scoped resolver exists.
- Replicate remains absent from selectable models.
- Composition reports consistent billing metadata for both single-provider and per-provider readiness.
- Existing provider catalog and staging composition tests cover the new behavior.

## Safety
- No provider is enabled by this batch.
- No credentials are created or exposed.
- No Replicate request or generation is made.
- No hosted migration, production deployment, paid infrastructure change or provider spending is performed.
