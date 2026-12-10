# Batch 215 — allow an Aleph 2.0-only Neon worker

## Defect

The provider registry intentionally permits an allowlisted Runway Aleph 2.0 transformation boundary without registering a generic video-generation adapter. The dedicated worker entrypoint nevertheless required at least one item in `provider.adapters`, then required generic `workerReady` and unconditionally called `startVideoWorker()`. The Neon runtime correctly keeps the generic video worker unconfigured when its adapter list is empty, so an otherwise-ready transformation-only worker could never start.

## Change

- Accept an empty generic adapter list only when the transformation worker gate is explicitly enabled and the provider registry supplies a transformation boundary.
- Preserve the generic video worker path unchanged whenever generic adapters are configured.
- For transformation-only composition, require private storage readiness and the dedicated `videoTransformations.workerReady` result, without requiring generic `workerReady`.
- Do not call `startVideoWorker()` when there are no generic adapters.
- Keep the transformation dependency factory and its billing, authorization, private-media, QA and lease-fencing checks mandatory.

## Verification

A regression test configures zero generic adapters and a real-shaped `runway:aleph2` transformation boundary. It proves that the transformation dependency factory receives the same provider registry, the generic worker is not started, and transformation startup is accepted only when transformation-specific readiness is true.

## Safety

Source, tests and documentation only. No Neon migrations, staging database queries or writes, provider calls, storage writes, worker deployment, paid resources, secrets, production changes, merges or deletions.
