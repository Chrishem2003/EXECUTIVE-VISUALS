# Batch 245 — bind Luma Ray 3.2 lifecycle to provider task receipt

## Change

Luma's Ray 3.2 adapter now emits a complete task identity tuple on submission and every polling outcome:

- `taskId`: exact persisted generation ID;
- `provider`: `luma`;
- `model`: `ray-3.2`.

This applies to queued, running, failed, completed-but-billing-pending and succeeded states. When Luma includes a model field in its generation record, it must match Ray 3.2; a conflicting or malformed value fails closed with `LUMA_VIDEO_MODEL_MISMATCH`.

The existing delayed credit-settlement behavior and retry scheduling remain unchanged.

## Regression coverage

Tests now assert identity on submission, failed, queued, billing-pending and succeeded receipts, and reject a conflicting provider-reported model.

## Safety

Source, tests and documentation only. No Luma API request, generation, provider spending, credentials, deployment, migration, paid resource, production change, merge or deletion was performed.
