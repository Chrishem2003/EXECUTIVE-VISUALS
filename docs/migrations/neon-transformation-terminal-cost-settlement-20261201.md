# Batch 201 — Terminal provider cost settlement

Date: 2026-12-01

## Scope

Complete financial disposition for Runway tasks that end in FAILED or CANCELLED/CANCELED after the provider accepted the request.

## Behaviour

1. Poll the exact provider task until it reaches a terminal state.
2. Read the provider's final `cost.credits` receipt from the task resource. Never substitute `estimatedCost` for actual cost.
3. Convert provider credits to exact USD micros and bind the receipt to the task ID, model, status and creation timestamp.
4. Persist the terminal cost under the active Neon worker lease before changing the internal task state.
5. Mark the internal transformation task failed while retaining its provider task ID, provider status, actual cost and evidence ID.
6. Settle customer credits from the verified provider charge. The same USD-to-customer-credit policy used for the reservation is used for settlement; unused reserved credits are refunded.
7. A zero-cost provider failure/cancellation releases the full customer-credit reservation.
8. If final provider cost exceeds the approved budget, quarantine the task and retain the customer-credit reservation for operator review. No automatic charge above the approved amount is permitted.

## Retry and idempotency

- If final cost is temporarily absent, the worker defers without releasing credits or submitting a second provider task.
- If customer-credit settlement is interrupted, the task and provider receipt remain durable. A retry reads the same failed task and replays the same settlement idempotency key.
- The task reservation RPC permits replay of a failed plan only when the exact matching failed task already exists.
- A terminal provider status must match the durable provider status and settlement evidence.
- Existing successful settlement receipts without the new `taskStatus` evidence field remain replay-compatible.

## Migration

`0022_terminal_transformation_cost_settlement.sql` adds:
- A worker-only, lease-fenced terminal-cost receipt RPC.
- A failed-task replay path for the exact existing task.
- Settlement support for succeeded, failed and cancelled provider outcomes.
- A readiness signal for the new RPC.

The migration is source-controlled and is applied only to disposable PostgreSQL in CI until staging application is explicitly approved.

## Commercial policy

For failed/cancelled tasks, the customer is charged only the verified provider cost within the approved budget. Remaining reserved credits are refunded. If the provider charges above the approved budget, the customer is not automatically charged the excess; the job is quarantined for review.

## Safety

No real Runway task was submitted, no customer credits were charged, no Neon staging migration was applied, and no production deployment or paid infrastructure provisioning occurred.
