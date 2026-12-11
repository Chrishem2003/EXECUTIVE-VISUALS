# Batch 238 — bind Runway task identity through polling and private output ingestion

## Change

The Runway cloud adapter now returns the exact task ID, provider and selected model for every task state: queued, running, failed, canceled and succeeded.

The Aleph 2.0 transformation adapter enforces that identity at both boundaries:
- Polling rejects a provider response whose task ID, provider or model differs from the submitted task, and rejects unsupported task states.
- Private output ingestion requires the exact same task ID, Runway provider and Aleph 2.0 model before inspecting or ingesting output URLs.
- Output URL collections must be bounded, unique, HTTPS-only and free of embedded credentials, ports and fragments before the configured host allowlist is evaluated.

## Regression coverage

- Assert stable task identity in every Runway task state.
- Reject mismatched task IDs, providers and models during polling.
- Reject unknown task states.
- Reject mismatched task receipts before any private ingestion call.
- Preserve successful Aleph 2.0 polling and private-ingestion behavior.

## Safety

Source, tests and documentation only. No provider requests, hosted database/storage writes, migrations, secrets/environment changes, billing mutations, paid infrastructure, deployment, restart, production changes, merge or deletion.
