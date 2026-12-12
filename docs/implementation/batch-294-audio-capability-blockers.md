# Batch 294 — precise audio capability readiness blockers

## Finding

The canonical Neon runtime already distinguishes why audio execution is unavailable: the ElevenLabs adapter may be absent, the provider-operation journal may not be ready, the private asset registry may be unavailable, or private object storage may not be ready. The workflow capability mapper forwarded only the boolean `audioExecutionReady`, and the node executor replaced every failure with `WORKFLOW_AUDIO_ADAPTER_NOT_REGISTERED`. The canvas therefore concealed the actual dependency blocking audio execution.

## Change

- Forward `workflowExecution.audioExecutionBlocker` through the capability manifest.
- Preserve the precise bounded blocker for speech, sound-effect and dubbing nodes.
- Keep the established adapter-not-registered fallback when no blocker is supplied.
- Continue returning no blocker when the runtime reports audio execution ready, even if a stale blocker field is present.
- Add regression coverage for adapter, journal, asset registry and private storage blockers.

## Verification

Exact-head Quality, Neon workflow execution integration, Neon PostgreSQL financial integration, Financial Intelligence and Billing self-service workflows are required before merge. No live provider run or staging acceptance is claimed.

## Safety

Feature-branch source/tests/docs only. No provider calls, storage writes, migrations, billing mutations, deployments, production changes or paid infrastructure.
