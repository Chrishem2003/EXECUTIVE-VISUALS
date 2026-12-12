# Batch 293 — complete workflow capability readiness propagation

## Finding

The canonical Neon runtime already computes separate readiness receipts for image generation and HeyGen video translation. The Supabase/Neon API's capability callback forwarded audio and video readiness but omitted image and translation readiness and their blocker codes. Consequently, the canvas capability manifest could report these two node types as unavailable even when their runtime adapters and governed dependencies were ready.

## Change

- Extract runtime-to-capability mapping into `buildNeonWorkflowCapabilityManifest`.
- Propagate image execution readiness and its precise blocker.
- Propagate video translation execution readiness and its precise blocker.
- Preserve existing asset, workspace, audio and video capability gates.
- Add tests for ready adapters, precise blockers and absent readiness receipts.

## Verification

Exact-head Quality, Neon PostgreSQL integration, Financial Intelligence and Billing self-service workflows remain required. No live provider or storage acceptance is claimed.

## Safety

Feature-branch source, tests and documentation only. No provider calls, object writes, database migrations, credit or billing mutations, deployments, production changes or paid infrastructure.
