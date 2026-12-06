# Batch 367 — Series Producer OTIO approval lifecycle verification

## Scope

Adds a focused automated regression gate for the browser-facing durable OTIO approval lifecycle delivered in Batch 366.

## Coverage

- Approval recovery is matched on the exact PostgreSQL project, series, season and source-revision token.
- When multiple matching records exist, the newest record is restored.
- A consumed approval restores its immutable revision metadata and persisted OTIO snapshot.
- Revocation is an explicit action against the approval-specific endpoint.
- Revoked approvals clear the old idempotency key so a replacement approval is a distinct ledger request.
- A stale source cannot expose the apply action, while an outstanding approval remains revocable.
- Apply is gated on an approved status and the same selected PostgreSQL project.

## CI

Adds `verify:series-otio-approval-ui` and includes it in `verify:batch:01`, which is already part of `verify:product`.

## Safety

This is a regression-test-only addition. It does not change application runtime behavior, database schemas, feature flags, provider credentials, production configuration or hosted data.
