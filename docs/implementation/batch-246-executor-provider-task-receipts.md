# Batch 246 — enforce provider task receipts at the execution boundary

## Problem

Provider adapters can return lifecycle data for a task that is not the task persisted in the submission ledger, or for a different provider/model. The durable executor previously accepted a successful lifecycle response without independently checking that identity tuple.

## Change

The shared cloud-video executor now requires every status response to include and exactly match:

- `taskId`: the provider task ID persisted in the submission ledger;
- `provider`: the provider selected by the leased job and adapter;
- `model`: the exact model selected by the leased job and adapter.

A missing, malformed or mismatched tuple fails closed with `VIDEO_PROVIDER_TASK_RECEIPT_MISMATCH` before cost resolution, customer-credit settlement or private output ingestion.

Runway and FAL adapters now emit the complete identity tuple on all lifecycle outcomes. Google Omni and Luma already emit the complete tuple in this dependency stack.

## Regression coverage

- Executor tests reject mismatched task IDs, providers and models.
- Executor tests prove cost resolution and output ingestion do not run after a receipt mismatch.
- Runway tests cover selected-model identity and model mismatch.
- FAL tests cover queued, running, failed, result-not-ready and succeeded receipts.

## Safety

Source, tests and documentation only. No provider API calls, paid generation, credentials, database writes, migrations, deployment, production changes, merges or deletions were performed.
