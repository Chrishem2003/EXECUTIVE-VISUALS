# Batch 237 — enforce the Aleph 2.0 provider authorization contract

## Change

The Neon staging provider registry now treats the transformation adapter and operation as part of the authorization contract.

- General transformation authorization is available only when Aleph 2.0 is explicitly registered.
- The adapter identity must be exactly `runway:aleph2`.
- The operation must be one of the worker's enumerated lifecycle operations: execute, submit, poll, download, private input preparation, private output publication, visual QA, actual-cost reconciliation or customer-credit settlement.
- Independent provider-submit authorization additionally requires the exact `submit` operation and the existing remote-execution and linked-workspace billing gates.
- Invalid adapter/operation combinations fail before the project permission lookup.

## Regression coverage

- Verify a non-Aleph provider registry cannot authorize Aleph transformation operations.
- Verify the exact adapter and allowlisted lifecycle operations are accepted when project authorization succeeds.
- Verify unknown adapters, unknown operations and non-submit operations on the submit callback fail closed without an authorization lookup.
- Verify the Aleph dependency composition forwards the complete authorization context unchanged.

## Safety

Source and test changes only. All execution gates remain unchanged and default-off. No provider calls, hosted database/storage writes, migrations, environment or secret changes, billing mutations, paid infrastructure, deployment, restart, production change, merge or deletion.
