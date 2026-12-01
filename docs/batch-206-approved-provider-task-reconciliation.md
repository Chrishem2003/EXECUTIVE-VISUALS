# Batch 206 — Reconcile an approved provider task to the original transformation

## Purpose

A worker can lose the response after a provider accepted a generation. Batch 204 added an immutable, two-person review record; this batch makes an approved `provider_task_found` determination operational.

## Flow

1. A worker claims the original job under its fenced lease and reserves/loads the original transformation task.
2. The repository reads the immutable submission receipt.
3. If the receipt is `dispatching` or `unknown`, the worker calls the new reconciliation RPC.
4. PostgreSQL requires an approved `provider_task_found` review, with a distinct reviewer from the opener.
5. The RPC locks the exact job, task, receipt and review; validates owner/project scope and the current unexpired worker lease; serializes provider task IDs with an advisory lock; and rejects any provider/task ID collision.
6. It attaches the already-existing provider task ID to the original submission receipt and transitions the original transformation from `submitting` or `submission_unknown` to `submitted` using the existing lease-fenced task transition.
7. The worker resumes normal polling of that provider task. No new provider POST is issued.

A `provider_absence_confirmed` review deliberately does not authorize resubmission in this batch. That requires its own safe no-submission and cost-evidence policy.

## Audit trail

The review event log now records a `reconciled` event with the approving operator, evidence reference/digest, and the worker ID that executed the lease-fenced attachment. The event table remains append-only.

## Safety boundaries

- The reconciliation RPC is executable only by the worker database role.
- It requires the exact active job lease, owner and project.
- A missing or unapproved review returns `reconciled=false`; the job remains ambiguous and held.
- Provider task ID conflicts fail closed.
- The code does not call a provider submission endpoint, cancel a provider task, settle provider cost, release customer credits, or create a replacement job.
- A replay with the already attached exact task identity is idempotent.

## Validation

The transformation verification suite includes tests for automatic recovery of a two-person-approved provider task, no-review fail-closed behavior, lease-context enforcement, migration grants, collision checks, append-only event history, and the absence of generation/credit side effects.

## Migration

`0025_approved_provider_task_reconciliation.sql` is source-controlled only. It has not been applied to any database. Apply only to isolated Neon staging after explicit approval.
