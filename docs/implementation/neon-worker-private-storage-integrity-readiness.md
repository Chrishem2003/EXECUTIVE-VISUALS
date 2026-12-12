# Neon worker private-storage integrity readiness gate

## Change

Every Neon worker that can ingest, publish or reconcile private media now requires both:

- a private-storage readiness probe; and
- an independent `verifyObject` read-back capability.

The contract applies to video generation, video transformation, workflow execution and ElevenLabs dubbing webhook workers. Application dispatch, workflow dispatch and worker readiness remain false when the configured storage adapter cannot verify private object bytes. The dedicated worker entrypoint rejects an incomplete storage provider registry before constructing the runtime.

## Verification

Regression tests cover missing read-back capability at runtime composition and dedicated-worker startup. Existing readiness tests now use a storage fixture that implements the complete private object contract. Exact-head CI is required before acceptance.

## Safety

Source/tests/docs only. No storage probe, object write, staging workflow dispatch, migration, secret change, worker deployment, service restart, production change or provider request was performed.
