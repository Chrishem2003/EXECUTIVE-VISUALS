# Batch 251 — return verifiable customer-credit settlement receipts

## Problem
The Aleph 2.0 dependency composition previously returned a synthetic string derived from the job ID as `ledgerEntryId`. The existing settlement RPC returned only balance, adjustment and replay state; it did not return the actual immutable ledger row ID. A zero-adjustment settlement legitimately creates no ledger row, so treating a fabricated ID as a ledger entry was incorrect.

## Implementation
- Add an additive Neon RPC that delegates to the existing idempotent settlement function, then returns the real credit-reservation UUID and the optional immutable ledger-entry UUID.
- Preserve the existing settlement ledger, idempotency key, tenant checks and atomic settlement function; do not create another wallet or ledger.
- Add a dedicated readiness RPC and require it before composing the Aleph 2.0 worker.
- Return both `customerCreditSettlementReceiptId` and the actual `customerCreditLedgerEntryId` (nullable when no ledger adjustment is required).
- Add contract tests for the receipt API and fail-closed readiness.

## Safety
This PR is source/test/documentation only. Migration 0022 is not applied to any hosted database. No storage writes, provider submissions, paid calls, secrets changes, service changes, deployments, production merges or data mutations are performed.
