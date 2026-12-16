# Batch 397 — connect governed providers to workflow-only Neon execution

## Problem

The dedicated Neon staging process deliberately avoided constructing provider adapters when only the durable workflow worker was enabled. That protected the legacy video queue from accidental startup, but it also meant the workflow node executor could not receive the already-governed Veo, HeyGen, fal or Runway provider adapters unless the separate legacy queue worker was enabled.

## Changes

- Add an explicit `workflowOnly` composition mode to the existing Neon staging provider registry.
- Keep the legacy `CLOUD_VIDEO_WORKER_ENABLED=true` gate mandatory for legacy video-queue mode.
- In workflow-only mode, continue to require both `VIDEO_GATEWAY_ENABLED=true` and `VIDEO_GATEWAY_ALLOW_REMOTE=true`, plus the exact provider's own credentials, allowlists, identity/consent resolver and pricing evidence.
- Construct the same provider adapters and private Neon storage for a workflow-only worker when at least one supported provider is explicitly configured.
- Pass those adapters only through `workflowVideoAdapters`; do not populate `workerAdapters` or start the legacy video queue.
- Pass a project-write authorization callback scoped to the workflow worker's Supabase project-access repository.
- Preserve existing startup readiness checks for PostgreSQL, private asset registry, private object storage, quote admission, settlement and dispatch.
- Add tests for workflow-only adapter composition and the no-legacy-worker handoff.

## Safety

This does not enable any provider or remote execution by default. It does not create credentials, consent records, rate cards, storage buckets, hosted migrations or provider requests. A workflow-only provider still requires the gateway gates and provider-specific gates. No production deployment, migration, paid infrastructure or provider spending is performed.

## Verification

GitHub Actions on this branch must pass the staging provider-adapter tests, Neon worker-process tests, workflow execution tests, PostgreSQL financial integration, quality checks and build/type checks before the batch is considered verified.
