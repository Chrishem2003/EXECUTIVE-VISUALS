# Batch 247 — bind provider submission receipts to the selected adapter

## Change

The durable cloud-video executor now validates the complete submission receipt before recording a provider task ID. A submission must return:

- a non-empty durable `taskId`;
- `provider` exactly matching the selected adapter;
- `model` exactly matching the selected adapter.

Any missing or mismatched field is treated as an ambiguous paid submission: the executor marks the ledger unknown and requires reconciliation. It does not persist the untrusted task ID, poll it, retry the paid POST, settle credits or ingest outputs.

Runway, FAL and Google Omni submission adapters now return the provider/model identity tuple. Luma already returned it. Together with Batch 246, both submission and polling boundaries now independently bind the task to the same provider and model. A mismatched polling receipt is quarantined by the worker rather than treated as an ordinary generation failure.

## Regression coverage

- Executor quarantines missing, conflicting provider and conflicting model submission receipts.
- Tests assert no task ledger record or polling occurs after a mismatch.
- Runway, FAL, Google Omni and Luma submission tests assert the complete identity tuple.

## Safety

Source, tests and documentation only. No provider API calls, paid generation, credentials, database writes, migrations, deployment, production changes, merges or deletions were performed.
