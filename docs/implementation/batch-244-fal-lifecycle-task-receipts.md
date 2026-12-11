# Batch 244 — bind FAL lifecycle status to provider task receipt

## Change

Every FAL status response now carries the same durable identity tuple:

- `taskId`: the validated persisted FAL request ID;
- `provider`: `fal`;
- `model`: the exact model selected by the adapter.

The identity is returned for queued, running, failed, result-not-ready and succeeded states. Status responses are validated before state interpretation; malformed status envelopes fail closed with `VIDEO_PROVIDER_STATUS_INVALID`. Queue position is included only when it is an integer. Provider failure text and codes are bounded before returning to the durable worker.

## Regression coverage

Tests cover all lifecycle identity receipts, exact model binding, failed status, temporary result-not-ready behavior and malformed status envelopes.

## Safety

Source, tests and documentation only. No FAL API call, provider spending, credentials, deployment, migration, paid resource, production change, merge or deletion was performed.
