# Batch 457 — governed Neon timeline rendering

## Objective

Close the durable workflow timeline-render gap by routing the existing cloud FFmpeg timeline renderer through the Neon worker's lease, private-asset and settlement boundaries.

## Implemented

- Adds a `timeline` capability to the Neon workflow node manifest. It remains unavailable unless a verified timeline adapter is injected and runtime, private storage, asset registry and Supabase workspace context are ready.
- Adds a Neon timeline adapter that reads a saved project timeline from the authorized Core PostgreSQL project workspace document and pins execution to the requested immutable timeline revision.
- Resolves each referenced source only through the owner/project-scoped Neon asset repository. Private source downloads use short-lived signed URLs and are rechecked for exact byte size and SHA-256 before FFmpeg sees them.
- Reuses the existing cloud FFmpeg timeline executor and renderer, including output probing, C2PA preservation evidence, output size bounds and cleanup of materialized source files.
- Publishes the rendered master to private Neon object storage and registers it in the PostgreSQL workflow asset registry. The renderer output cap is aligned with the registry's 250 MiB asset limit; storage verification is required before registration. A deterministic publication identity makes retries idempotent and rejects different output bytes for the same publication key.
- Requires a durable measured-compute settlement receipt before the workflow node can complete. Output publication alone is not a successful workflow result.
- Adds adapter, tenant scope, stale revision, source integrity, output publication, settlement and capability/dispatch tests to the Neon workflow execution and node-parity verification suites.
- Wires an explicit timeline adapter/factory through the Neon runtime and dedicated worker process; the worker resolves saved timeline documents from the same Core PostgreSQL project workspace repository used by the timeline API, without writing workspace data. No adapter is silently constructed with a fake cost ledger.

## Safety boundary

This is feature-branch code only. The adapter is not auto-instantiated; staging must inject the real timeline compute-cost settlement callback and the existing private storage and Core PostgreSQL timeline workspace dependencies. The timeline capability therefore remains blocked until runtime readiness proves the complete adapter is registered. No migration, provider spend, storage upload, staging restart, production deployment or infrastructure change was performed.

## Acceptance still required

- Exact-head CI on this PR and its consolidated feature branch.
- Isolated staging render using an approved test timeline and private source assets.
- Verify C2PA behavior, output read-back/checksum, settlement ledger entry, lease-loss/cancellation recovery and tenant isolation.
- Complete the broader SQLite-to-PostgreSQL API executor cutover and historical SQLite recovery assessment tracked by issue #953.
