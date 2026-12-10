# Batch 221 — integrate the Aleph 2.0-only worker path

## Defect

The default Neon provider registry can intentionally expose an allowlisted Runway Aleph 2.0 transformation boundary without registering a generic video-generation adapter. The dedicated worker process nevertheless required at least one generic adapter, required generic `workerReady`, and unconditionally started the generic video worker. A transformation-only staging worker could therefore never start even when its dedicated transformation dependencies and readiness were valid.

## Change

- Accept an empty generic adapter list only when `NEON_VIDEO_TRANSFORMATION_WORKER_ENABLED=true` and the provider registry supplies its explicit transformation boundary.
- Preserve the existing generic worker path when generic video adapters are configured.
- For a transformation-only worker, require private storage readiness and the dedicated `videoTransformations.workerReady` result.
- Do not start the generic video worker when the generic adapter list is empty.
- Keep the existing real `createNeonAleph2TransformationDependencies` composition mandatory; it receives the same provider registry, canonical storage, Neon repositories, financial ledger and quote policy from the runtime.
- Keep all remote execution, linked-workspace billing, source authorization, QA, private publication, and transformation gates unchanged and default-off.

## Regression coverage

- A transformation-only provider registry can start its dedicated worker without starting the generic video worker.
- The real-shaped dependency factory receives the exact provider registry and canonical worker context.
- Transformation-only mode is rejected before runtime creation when the dedicated worker gate is disabled.
- Existing generic worker startup and readiness tests remain intact.

## Verification and safety

This is a source/test/documentation-only change. Exact-head CI is required before this batch can be considered verified. No live staging database queries or writes, migrations, provider requests, storage uploads, deployments, billing changes, secrets changes, production changes, merges, or deletions are performed. The worker remains default-off; no staging acceptance run is triggered. A live acceptance run still requires separate explicit owner approval and a reviewed spend ceiling under issue #994.
