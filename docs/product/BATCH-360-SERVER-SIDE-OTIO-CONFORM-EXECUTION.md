# Batch 360 — Server-side approved season OTIO conform execution

## Purpose

Close the orchestration gap between the durable approval ledger, canonical season assembly, pure in-memory conform operation and immutable revision store.

## Implemented

- Adds a server-only execution service; no HTTP route accepts a browser-supplied conform result.
- Requires an explicit project authorization callback before loading source data.
- Reloads the authoritative series and season through an injected trusted server repository.
- Rebuilds the season assembly and source revision token at apply time.
- Loads the durable approval in the actor's PostgreSQL scope and verifies approver, project/series/season, status and source revision.
- Reconciles the imported OTIO document against the rebuilt assembly and regenerates the plan.
- Recomputes the exact SHA-256 plan fingerprint and compares the exact approved action IDs.
- Applies only the approved conform to a detached in-memory OTIO copy.
- Passes the result to the atomic PostgreSQL revision store, which consumes the approval and records the checksummed snapshot and audit event in one transaction.
- Allows an already-consumed approval to reach the revision store for exact idempotent replay; revoked approvals fail closed.
- Adds tests for successful orchestration, authorization denial, stale source, plan mismatch, revoked approval, and consumed-approval replay.

## Explicit boundary

The service does not itself implement the authoritative series repository or a public endpoint. Its composition must supply a trusted loadAuthoritativeSeason callback backed by the canonical persisted source of record, and a project authorization callback. The imported OTIO remains untrusted input and is never treated as authoritative source data.

The operation does not import media, call providers, reserve credits, render, publish or change production configuration.

## Verification

The service tests and syntax check are part of verify:core-postgres-season-otio-approvals and verify:core-postgres-api-syntax. PostgreSQL migration 0004 is applied and verified in the disposable core PostgreSQL CI workflow. Live hosted staging acceptance remains a separate release gate.
