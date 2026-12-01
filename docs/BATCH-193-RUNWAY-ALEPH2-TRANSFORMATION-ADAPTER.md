# Batch 193 — Runway Aleph 2.0 transformation adapter

## Implemented

Adds a provider-specific bridge from the existing Runway cloud adapter to the durable Neon `video.transform` worker contract.

- Maps approved transformation plans to Runway's `aleph2` `video-to-video` operation.
- Resolves source and keyframe bytes only from the owner/project-scoped Neon media boundary supplied by the worker.
- Preserves provider keyframe timestamps in seconds after conversion from normalized plan positions using probed source duration.
- Uses the existing Runway ephemeral upload and durable task submission path.
- Maps provider queued/running/succeeded/failed/cancelled states to the worker state contract.
- Requires a configured output-host allowlist before output ingestion.
- Requires a single owner/project-scoped private object receipt from the output-ingestion callback; the final workflow asset registration still happens after visual QA.
- Converts authoritative Runway billing evidence to exact integer micros and rejects missing/unrepresentable cost evidence.
- Exposes adapter-native non-billable pricing preflight and actual-cost resolver methods; Neon runtime can derive both from the adapter registry.
- Passes the fenced job context to provider submission, polling, ingestion and cost reconciliation.

## Tests

```sh
node --test server/tests/runway-aleph2-transformation-adapter.test.mjs
node --test server/tests/cloud-video-transformation-executor.test.mjs
```

Tests cover Aleph2 payload preparation, timestamped keyframes, provider state mapping, private output receipt validation, host allowlisting, exact billing conversion and quote preflight.

## Integration boundary

This adapter is not activated by default and makes no provider request during construction. The staging host must still provide:
- A Runway adapter configured with explicit remote-execution gates and an owner-scoped private input resolver.
- A strict output-host allowlist and a private object-ingestion callback returning the required object receipt.
- Neon private media I/O that probes source duration, verifies private source/keyframe bytes and registers final workflow assets after QA.
- Visual QA and a current non-billable pricing quote.

No provider requests, credit charges, migrations, storage provisioning, secrets or production deployments are performed by this batch.
