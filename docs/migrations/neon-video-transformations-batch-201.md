# Batch 201 — Failed-task provider-cost reconciliation

This migration is source-controlled only. It is **not** applied to Neon staging or production.

## What it adds

- A durable `cost_recorded` financial-reservation state for terminal provider tasks that did not produce a deliverable result.
- A provider-cost ledger receipt for failed, cancelled, QA-rejected and over-budget tasks, using the exact final Runway task-cost receipt.
- Budget-policy accounting that releases the approved provider-cost hold and books the actual cost, including an explicit overrun amount when actual cost exceeds the approved ceiling.
- Multi-action settlement receipts so a provider-cost record and a later zero-cost customer-credit release can both be recorded without overwriting either receipt.
- A zero-cost-only automatic customer-credit release. It requires a failed/cancelled durable task, exact provider task ID, a recorded final cost of zero, and a matching immutable provider-cost ledger row.
- Worker-only, lease-fenced RPCs for recording terminal cost and releasing verified zero-cost customer-credit holds.
- A readiness RPC required before the transformation worker can start.

## Runtime policy

1. For a terminal failed/cancelled provider task, the worker obtains `cost.credits` from the terminal Runway task detail.
2. The worker records provider cost and updates the provider budget ledger before finalizing the transformation task as failed.
3. If final provider cost is exactly zero, the worker may release the customer-credit reservation automatically.
4. If provider cost is non-zero, the customer-credit reservation remains held for explicit administrative/customer-resolution policy. The system does not silently charge or refund it.
5. Over-budget provider costs are recorded even when they exceed the approved ceiling. They are flagged as budget overruns; the output is not published.

## Verification

- `npm run verify:transformations`
- `psql "$NEON_WORKER_DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/verify-neon-video-transformations-postgres.sql`

The SQL verification command is read-only. It does not apply migrations.

## Explicitly not performed

- No migration applied.
- No production database or deployment changed.
- No provider generation or paid request made.
- No customer wallet or paid infrastructure changed.
