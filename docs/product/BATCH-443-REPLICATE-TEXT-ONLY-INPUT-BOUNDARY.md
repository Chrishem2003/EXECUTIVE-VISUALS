# Batch 443 — Replicate text-only input boundary

## Implementation
- Aligns the provider adapter's final input boundary with the workflow request contract.
- Explicitly rejects normalized private asset IDs, reference collections, source-video/frame fields, file inputs and common image/video URL aliases until an owner-scoped media resolver is implemented.
- Recursively rejects HTTPS, data, GCS, S3 and file URIs anywhere inside provider input, including nested arrays and objects.
- Bounds nested input structure to 12 levels and 1,000 values before the provider POST.
- Requires plain JSON values, finite numbers, bounded key names and no prototype/reserved keys.
- Repeats validation at submission time so callers cannot bypass the prepare-input guard by invoking the adapter directly.

## Acceptance
- Normalized referenceImageAssetIds/referenceVideoAssetIds are rejected.
- Nested image/video inputs and raw media URLs/data URLs are rejected.
- Plain text-to-video input remains supported.
- Provider submission and private output ingestion tests continue to exercise the pinned-version and cost-settlement contracts.

## Safety
Reference media remains deliberately unavailable until a project-scoped resolver can authorize, read and integrity-check the source asset. No provider request, live generation, credential access, migration or deployment is performed by these tests.
