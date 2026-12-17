# Batch 353 — OTIO conform conflict semantics

Date: 17 December 2026  
Target: canonical staging integration branch  
Status: implementation submitted for exact-head CI

## Problem

The durable OTIO revision store correctly detects an idempotency key or approval being reused for a different conform snapshot and raises `OTIO_REVISION_IDEMPOTENCY_CONFLICT`. The execution API did not classify that known conflict alongside stale-parent conflicts, so the generic error handler returned HTTP 503. A caller could interpret a deterministic conflict as a temporary infrastructure outage and retry an operation that must instead be reconciled.

## Change

- Map `OTIO_REVISION_IDEMPOTENCY_CONFLICT` to HTTP 409 in the PostgreSQL OTIO conform execution API.
- Add an API regression proving the conflict code and HTTP status are preserved.
- Keep the approval API's existing `OTIO_APPROVAL_IDEMPOTENCY_CONFLICT` mapping unchanged.
- Do not weaken the revision store's idempotency, approval-consumption, transaction or immutable-snapshot checks.

## Verification

Run:

```sh
node --test server/tests/core-postgres-season-otio-execution-api.test.mjs
npm run verify:core-postgres-season-otio
npm run verify:core-postgres-api-syntax
```

The full PostgreSQL integration suite must run with the isolated disposable `CORE_POSTGRES_TEST_URL` configured in CI. Local source edits alone do not constitute hosted staging acceptance.

## Safety

No migration, hosted database write, customer billing/credit mutation, provider submission, media import, production merge or deployment is part of this batch. The PR targets the canonical staging branch only.
