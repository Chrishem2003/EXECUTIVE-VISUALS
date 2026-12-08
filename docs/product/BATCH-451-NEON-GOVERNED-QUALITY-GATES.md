# Batch 451 — governed Neon media quality gates

## Objective

Connect the existing FFprobe/FFmpeg media inspection and quality report to the durable Neon workflow node executor without creating a parallel media pipeline.

## Implemented

- Adds a dedicated `quality-check` adapter that calls the existing cloud media executor with the existing `media.probe` job type.
- Resolves the source asset through the tenant-scoped PostgreSQL workflow asset repository and requires matching immutable job/run owner and project identities.
- Requires a ready private source asset before inspection; raw paths, URLs and caller-supplied storage references are not accepted.
- Requires a lease-aware inspection call and a durable, measured compute-cost settlement receipt before returning a node result.
- Validates the versioned FFprobe/FFmpeg quality report and returns bounded report fields, findings and explicit limitations.
- Supports explicit minimum width/height delivery constraints. Automated warnings and errors do not count as a pass; the node returns a boolean pass result for downstream deterministic branch nodes.
- Registers the adapter through the Neon runtime's explicit prebuilt-adapter or staging factory injection point and reports fail-closed readiness/blocker state.
- Adds tests for scope, missing assets/reports, warnings, dimension policy, settlement, capability readiness and executor dispatch.

## Important quality semantics

A `passed` result means only that the configured automated checks completed with no errors or warnings. It is not a perceptual-quality guarantee, legal/rights clearance, colour-accuracy certification, loudness-standard certification or human editorial approval. Heuristic findings and unavailable signal checks remain visible in the report.

## Remaining gaps

- Timeline rendering is still blocked pending an authoritative PostgreSQL timeline document/asset contract and a lease-fenced renderer that publishes a private output asset with cost/provenance evidence.
- Quality adapter factory must be supplied by the isolated staging composition with the real cloud-media executor and durable compute-cost settlement callback.
- Live staging private-storage, lease-recovery and tenant-isolation acceptance remain mandatory.
- The active API workflow dispatcher still uses SQLite on main; this branch does not complete issue #953's full PostgreSQL cutover.

## Safety

No staging migration, service restart, production deploy, provider spend, paid infrastructure, billing mutation, historical data export or destructive cleanup is performed. The adapter is not automatically instantiated or enabled.
