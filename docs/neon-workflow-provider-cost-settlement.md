# Neon workflow provider-cost settlement

Batch 252 adds a strict settlement coordinator for the durable workflow worker. It reconciles every admitted provider reservation against one independently verified provider receipt before the existing lease-fenced PostgreSQL settlement function can release credits or post actual cost.

## Runtime composition

Supply `workflowProviderEvidenceResolver` and the existing `quoteCustomerCredits` callback to `createNeonStagingRuntime`. The runtime composes `workflowSettlementResolver` using `createNeonWorkflowProviderCostSettlementResolver`.

The provider-evidence resolver receives:

- the workflow run and durable job;
- the reserved financial context;
- one exact provider reservation and its immutable quote line;
- durable node outputs and checkpoints;
- terminal status, output and error.

It must independently query or verify authoritative provider task, usage or invoice evidence. Worker output, a client-supplied amount, a missing task ID or a timeout is not proof of a zero charge.

## One receipt per reservation

The resolver must return exactly one evidence record for every admitted provider reservation. The coordinator checks:

- exact node, provider, model, currency, request hash and approval identity against the immutable quote;
- unique node and evidence IDs;
- supported evidence types: `provider_task_receipt`, `provider_invoice`, `provider_usage_reconciliation`, `verified_no_submission`, `verified_no_charge_cancellation`, and `verified_no_charge_failure`;
- a bounded evidence reference and stable evidence ID;
- provider task ID for every billed evidence type;
- zero actual amount for every verified no-charge type;
- actual USD cost does not exceed the reservation for that node.

A provider invoice ID shared by several tasks should be represented with distinct line-level evidence IDs. If a provider reports an amount above the approved reservation, settlement fails closed; it does not silently increase the approval or debit additional credits.

## Credit settlement

Actual provider amounts are summed using integer micro-USD arithmetic. The coordinator calls the same server-owned `quoteCustomerCredits` policy used for admission to calculate actual customer credits. A zero-cost settlement releases the reserved credits; otherwise the final credit amount must be a valid integer no greater than the original reservation.

The coordinator returns the exact `providerEvidence` array and `actualCredits` expected by the existing Neon worker. The worker then calls the existing lease-fenced `finalize_workflow_execution_financials_v1` transaction, which rechecks the lease and reservations, records provider actuals, updates spend policies, settles the customer credit reservation and journals any credit adjustment atomically.

## Failure and cancellation rules

- A missing provider receipt is not treated as a no-charge result.
- Cancellation after provider submission requires a provider-confirmed cancellation/no-charge receipt or a billed receipt showing the actual charge.
- Failed workflows still require one verified outcome for each admitted provider reservation.
- If provider evidence cannot be verified, the settlement resolver throws and the worker does not finalize financials. The reservation remains for recovery/reconciliation rather than guessing.
- No provider API call is made by this coordinator. The host's provider-evidence resolver owns authenticated provider lookups, invoice retrieval and provider-specific verification.

## Operational boundaries

This is a settlement coordinator, not a provider adapter or payment processor. It does not create approvals, call a generation endpoint, increase spend limits, apply hosted migrations or deploy a worker. Keep provider-evidence resolver credentials server-side and use least-privilege read-only provider access wherever possible.
