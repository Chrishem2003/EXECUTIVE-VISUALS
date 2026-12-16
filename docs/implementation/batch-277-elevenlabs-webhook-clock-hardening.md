# Batch 277 — fail closed on ElevenLabs webhook clock configuration

## Finding

The signed webhook verifier compared the provider signature timestamp to the configured server clock, but accepted non-finite or non-integer clock values. With a NaN clock, the stale-signature comparison could evaluate false and allow an otherwise valid signature outside the replay window. The configurable tolerance was also not range-checked.

## Changes

- Require the verifier clock to be a positive safe-integer Unix timestamp in milliseconds.
- Return an explicit 503 configuration error when the clock is invalid.
- Require an integer replay tolerance between 1 and 3,600 seconds.
- Keep HMAC-SHA256 verification, constant-time signature comparison, raw-body hashing, payload bounds, event allowlisting and durable inbox behavior unchanged.
- Add regression tests for NaN, infinity, zero, negative, string and Date clock inputs; invalid tolerances; and ensuring an invalid clock never reaches the inbox repository.

## Safety

Deterministic source, test and documentation changes only. No webhook deliveries, provider calls, dubbing generation, storage writes, database writes, migrations, credential changes, deployments or production changes.
