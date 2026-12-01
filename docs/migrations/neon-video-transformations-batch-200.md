# Batch 200 — Neon video transformation financial settlement

This migration is source-controlled only. It is **not** applied to the connected Neon staging branch or production.

## Prerequisites

Apply only to the explicitly approved, isolated Neon staging branch after migrations 0001–0020 have been reviewed and the target branch identity has been verified.

## What it adds

- A durable, owner/project-scoped transformation financial reservation bound to the exact queue job, approved plan, transformation task, adapter, provider/model, currency, provider-cost ceiling and customer-credit quote.
- Reuse of the existing per-owner/provider/model budget policy, including per-job ceilings, aggregate reserved-plus-spent limits and rolling 24-hour request limits. Transformation reservations increment the same budget totals; verified no-submission releases return the budget hold and remove the unsubmitted usage reservation.
- Atomic customer-wallet reservation using the existing append-only `billing_credit_ledger` and `billing_credit_reservations` tables.
- A separate immutable provider-cost ledger for completed `video.transform` tasks.
- Immutable settlement receipts, including the case where a fully refunded provider task produces zero net customer credits and therefore no non-zero ledger adjustment.
- A release RPC that can release a customer-credit hold only when the durable task is failed and has no provider task ID. Ambiguous submissions and tasks with provider task IDs are never auto-released by this path.
- Worker-only security-definer RPCs with pinned search paths. The API and worker roles receive no direct table access.

## Runtime behavior

1. Dispatch obtains a fresh non-billable provider quote and a server-calculated customer-credit quote using the configured `NEON_CUSTOMER_CREDITS_PER_USD` policy.
2. The worker reserves customer credits against the approved provider-cost ceiling before the provider submission transition.
3. After private output publication, visual QA and authoritative terminal Runway task-cost reconciliation, the worker settles actual customer credits using the same policy and stores the provider-task receipt digest.
4. A retry uses the same job/task/idempotency identities. A verified pre-submission rejection can release the hold. An ambiguous or already-submitted task remains reserved for reconciliation.

The customer-credit conversion is a staging policy, not a published commercial price or margin guarantee. Provider cost and customer-credit units remain separate.

## Verification

Run the transformation test suite and the PostgreSQL privilege/readiness script:

- `npm run verify:transformations`
- `psql "$NEON_WORKER_DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/verify-neon-video-transformations-postgres.sql`

The PostgreSQL command is a read-only verification script. It does not apply migrations.

## Explicitly not performed

- No migration applied.
- No production database or deployment changed.
- No provider generation or paid request made.
- No customer credits granted, charged or modified.
- No paid infrastructure provisioned.
