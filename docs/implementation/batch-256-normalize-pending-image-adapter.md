# Batch 256 — normalize pending image adapter identity

## Summary
The first exact-head CI run for Batch 255 found one catalog-contract mismatch: Nano Banana 3 correctly declared itself non-executable but omitted the explicit `executionAdapter: null` field expected by the provider registry test contract.

The model catalog now emits that explicit null value. This makes the absence of an execution adapter machine-readable instead of relying on an absent property.

## Safety
No provider request, paid generation, credit reservation, storage write, migration, secret mutation, deployment or production change.
