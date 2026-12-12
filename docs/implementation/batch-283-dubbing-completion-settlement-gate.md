# Batch 283 — require settlement confirmation before dubbing webhook acknowledgement

## Change

The ElevenLabs dubbing webhook worker now treats a provider-reported `completed` state as insufficient by itself. The completion adapter must return the explicit boolean `settled: true` before the inbox event can be acknowledged as `processed`.

A completed result without settlement confirmation is moved to `reconciliation_required` with the stable code `ELEVENLABS_DUBBING_COMPLETION_UNSETTLED`. This prevents a provider lifecycle event from being treated as financially complete when the durable settlement contract has not confirmed it.

## Regression coverage

- Explicit `settled: false`, missing settlement, and null settlement cannot produce a processed inbox event.
- Explicit `settled: true` retains the normal processed path.
- Existing failed/stale and retryable lifecycle paths remain unchanged.

## Scope and safety

Feature-branch source, tests and documentation only. No provider calls, webhook deliveries, database/storage writes, migrations, credentials, billing mutations, paid infrastructure, deployments, production changes, merges or deletions. Provider execution and runtime gates remain default-off.