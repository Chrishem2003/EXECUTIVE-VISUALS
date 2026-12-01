# Batch 207 — Approved provider absence and verified unsubmitted-credit release

## Purpose

Batch 206 deliberately allowed only an independently approved `provider_task_found` review to attach an existing provider task. An approved `provider_absence_confirmed` review remained held because absence evidence must not silently authorize a second billable provider POST.

Batch 207 closes that gap without enabling an automatic retry.

## Resolution contract

The worker can resolve an absence review only when all of the following are true:

- The original queue job is still processing under the exact, unexpired fenced worker lease.
- The original submission receipt is `unknown` (not `dispatching`) and has no provider task ID.
- The original transformation task is `submission_unknown` and has no provider task ID.
- A two-person review is approved with decision `provider_absence_confirmed`; the opener and reviewer must be different people.
- Both the original evidence and independent approval evidence have durable references and SHA-256 digests.
- There are no provider identity conflicts, terminal provider-cost records, or settlement receipts.

If any condition is missing, the attempt remains held.

## Atomic closure

Within one PostgreSQL transaction, the worker-only RPC:

1. Changes the original receipt from `unknown` to `rejected` using a narrowly scoped transaction-local guard.
2. Transitions the original task from `submission_unknown` to `failed` under the same active worker lease, with error code `PROVIDER_TASK_ABSENCE_CONFIRMED`.
3. Calls the existing `release_unsubmitted_video_transformation_credits_v1` ledger RPC with the two-person evidence.
4. Releases only the original reserved customer credits, writes the immutable refund ledger entry and settlement receipt, releases the provider budget reservation, and removes the usage reservation.
5. Appends an `absence_resolved` audit event with the independent approver, evidence digest and worker ID.

The wrapper is idempotent. It replays the original release receipt and never credits the account a second time.

If no financial reservation exists, the task and receipt can still be closed, but no credit is created. If an existing cost, settlement or identity conflict is detected, the transaction fails closed.

## Worker behavior

The transformation repository attempts approved task-found reconciliation first. If that does not resolve the unknown receipt, it attempts the approved-absence RPC. A resolved absence returns the original task as terminally failed and carries the durable credit-release receipt back to the worker.

The executor stops before any provider submission. The worker does not invoke the generic credit-release path a second time; it finishes the original job as failed. A new generation attempt requires a separate newly approved customer request.

## Security and validation

- The absence-resolution RPC is executable only by `executive_visuals_worker_login`.
- It requires the exact active worker lease, owner and project.
- The API role cannot call the RPC.
- Receipt identity remains immutable; only the validated transaction can make the narrow `unknown` → `rejected` transition.
- Credit ledger and settlement records remain append-only and idempotent.
- Disposable PostgreSQL integration covers a real credit reservation, release, restored balance, budget release, usage-reservation cleanup, immutable audit event and replay.
- Unit tests cover repository recovery, executor no-submit behavior and worker no-double-release behavior.

## Migration

`0026_approved_provider_absence_release.sql` is source-controlled only. It has not been applied to any database. Apply only to isolated Neon staging after explicit approval.
