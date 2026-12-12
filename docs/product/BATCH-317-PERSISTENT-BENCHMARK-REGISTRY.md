# Batch 317 — Persistent benchmark intelligence registry

## Why this exists

Batch 315 introduced a deterministic evidence aggregator and Batch 316 introduced quality/latency route objectives. The missing control plane was a durable, owner-scoped place to publish benchmark definitions, submit immutable scorecards, independently review them, and retrieve only approved and fresh evidence for routing.

## Implemented

- SQLite-backed benchmark definitions keyed by owner, benchmark ID/version, task category and task type.
- Draft → published → retired lifecycle; published rubric/scope metadata is immutable.
- Scorecard submission is accepted only against an exact published benchmark definition and matching rubric version.
- The registry independently recomputes every submitted scorecard from its attempt evidence with the Batch 315 aggregator. Caller-supplied aggregate values that do not match are rejected.
- Every successful attempt's human reviewer must be a registered platform user distinct from the scorecard submitter.
- Submission idempotency keys cannot be reused with different evidence.
- Scorecards are immutable after submission; review decisions are final.
- A reviewer distinct from the submitter must provide a meaningful reason before approval or rejection.
- A new approval supersedes the prior approved scorecard for the same exact owner/benchmark/version/task/provider/model scope.
- Approved evidence expires after a bounded 1–90 day freshness window (30 days by default).
- Routing reads only approved, unexpired scorecards for published exact benchmark scopes.
- Registry events are SHA-256 hash chained per owner; database triggers reject event update/deletion and scorecard deletion.
- Adds a registry-backed route-planning helper that loads approved evidence before invoking Batch 316's planner.
- Adds tests for owner isolation, rubric matching, aggregate recomputation, reviewer independence, idempotency, supersession, expiry, append-only protections and route integration.

## Important trust boundary

The registry persists reviewer IDs and rejects unknown or self-submitted review identities, but the HTTP/API caller must still authenticate users and enforce owner/project membership before calling these functions. This batch adds the persistence/service layer and planner integration, not public API routes or UI. Provider cost references must be reconciled by a trusted usage/settlement ingestion process before scorecard submission. The hash chain detects partial tampering against the supplied history; a separately retained trusted checkpoint is required to detect complete-history replacement.

## Runtime and deployment

- Tables are initialized idempotently by `initializeModelBenchmarkRegistry(db)`.
- Storage is the existing SQLite database connection; no new service, paid infrastructure or secret is required.
- Production use remains subject to the platform's durable-database/backup readiness gates. SQLite on ephemeral storage is not a production persistence solution.
- No provider requests, customer credits, migrations on production, or deployment are performed by this batch.

## Verification

`npm run verify:model-benchmark-registry`

Also run the existing benchmark scorecard and video-edit route planner checks, typecheck, build, and the full required CI/product workflows before merge.
