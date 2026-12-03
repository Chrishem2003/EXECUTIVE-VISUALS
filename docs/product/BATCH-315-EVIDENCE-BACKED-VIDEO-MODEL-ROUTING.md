# Batch 315 — Evidence-backed video model benchmarking and routing

## Competitive rationale

Runway Media Router (announced July 23, 2026) exposes cost, quality and latency preferences, hard price ceilings, allow/deny policies, reusable routing configuration and dry-run explanations. Adobe Firefly's November 2026 release adds model auto-selection, plan approval and persistent creative preferences. Higgsfield's November 21, 2026 Editing Room adds selected-moment edits and stacked changes.

Executive Visuals now needs the evidence layer that makes quality and latency routing trustworthy, not merely configurable.

## Implemented

- Adds a versioned video-edit benchmark record contract.
- Requires provider/model identity, pinned model version, benchmark suite/version, task, resolution, duration, sample and fixture IDs, request/fixture/output hashes, measured timestamp, execution result, latency and actual settled USD cost.
- Requires at least five samples across three distinct fixtures before a benchmark summary is considered.
- Computes measured P50/P95 latency and median actual provider cost.
- Separates execution success from human-reviewed quality.
- Requires five independently reviewed quality dimensions: visual quality, prompt adherence, temporal consistency, identity consistency and artifact control.
- Computes a transparent equal-weight median quality score only after complete review.
- Rejects stale/future, malformed, duplicate, undersampled and incomparable records.
- Keeps different suite versions, model versions, tasks, resolutions and durations in separate groups.
- Extends the edit route planner with cost, quality and latency objectives.
- Quality/latency selection requires fresh evidence matching the exact request and the exact model version pinned in provider registry metadata.
- Retains hard cost ceilings, allow/deny policy, dry-run behavior and no-provider-call/no-credit-reservation guarantees.
- Adds dedicated tests and a required CI verification step.

## Important current limitation

No provider model in the existing registry is automatically assigned a benchmark version by this batch. Quality/latency routing therefore remains fail-closed until an operator verifies a provider's immutable model revision and pins it in registry metadata, then supplies real benchmark samples. No benchmark data or provider performance scores are fabricated.

The benchmark summary function expects records from a trusted server-side evidence loader. That loader must independently resolve private outputs, verify the referenced artifacts and review hashes, enforce tenant access and preserve append-only evidence before exposing records to the planner. This batch does not claim that such an ingestion service is already deployed.

## Safety boundary

Planning and evidence contracts only. No provider calls, generation jobs, spend reservations, credit mutations, timeline writes, database migrations, paid infrastructure or production deployment.

## Verification

`npm run verify:video-model-benchmark`

The CI quality workflow now runs the benchmark and route-planner tests. Typecheck, build, PostgreSQL verification and all other required CI workflows must pass before merge.
