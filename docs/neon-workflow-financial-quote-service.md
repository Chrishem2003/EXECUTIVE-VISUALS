# Neon workflow financial quote service

`createNeonWorkflowFinancialQuoteService` builds the quote callback consumed by `createNeonWorkflowExecutionApplication`. It is deliberately non-billable: it estimates provider costs, resolves already-issued budget approvals, and calculates the credit reservation. It does not create approvals, call provider APIs, or debit credits itself.

## Required server-side dependencies

- `quoteNode({ node, nodeId, ...scope })`: a registered provider/model estimator. Return `null` for non-provider nodes. For billable nodes return provider, model, `currency: "USD"`, `estimatedAmount` (up to six decimal places), and the exact JSON provider request used to derive the quote.
- `resolveApprovedBudget(scope)`: look up a pre-existing, unexpired approval for the exact owner, project, provider, model, node and request hash. Return `{ approvalId, approvedMaxAmount, expiresAt }`. It must never silently create or widen an approval.
- `creditsForUsd({ ownerId, projectId, currency, amountMicros })`: the server-owned conversion policy. Return a positive integer credit amount.

## Composition

There are three supported server-side composition paths:

- Supply a complete `runtimeOptions.workflowQuoteService` callback when the host owns the entire quote/approval integration.
- Supply `runtimeOptions.workflowDescribeProviderNode` and `runtimeOptions.workflowProviderRateCardResolver` together to use the built-in verified rate-card estimator. The descriptor converts a frozen workflow node into an exact provider request plus explicit billable usage quantities; the resolver returns the matching source-evidenced USD rate card. The runtime composes this estimator with the existing approval resolver and customer-credit policy.
- Supply `runtimeOptions.workflowQuoteNode` when the host owns only the exact provider/model estimator. The Neon runtime composes the quote service using its restricted `workflowExecutions.resolveApprovedBudget` resolver and the same `quoteCustomerCredits` policy used by video approvals and settlement. `workflowQuoteTtlMinutes` optionally bounds the quote lifetime (1–60 minutes).

The Neon approval lookup used by both estimator paths is provided by migration `0020_workflow_budget_approval_resolution.sql`, which exposes a narrow read-only SECURITY DEFINER function to the API role. It returns only an exact, unconsumed, unexpired approval whose amount and provider policy cover the current request. The worker role cannot execute it, and the API cannot read the underlying approval table. The final atomic admission transaction revalidates and consumes the approval under lock. Batch 247 continues to supply the separate project write/read/approval authorization callbacks and audit callback.

## Actual provider-cost settlement

Batch 252 also supports `runtimeOptions.workflowProviderEvidenceResolver` together with the same `quoteCustomerCredits` policy. The runtime composes a lease-fenced settlement resolver that requires one independently verified actual-cost or verified no-charge receipt per admitted provider reservation. It checks the exact immutable quote scope, prevents duplicate evidence, rejects actual costs above each reservation, and computes actual customer credits with the shared policy. See [the provider-cost settlement contract](./neon-workflow-provider-cost-settlement.md).

A missing receipt is never treated as a zero-cost result. If provider evidence cannot be verified, the worker leaves financial settlement pending for recovery/reconciliation rather than releasing the reservation.

## Guarantees

- The immutable workflow snapshot hash is revalidated before any quote adapter runs.
- Every included node is accounted for exactly once; at least one billable provider node is required.
- Each provider request is canonicalized and size-limited to 256 KiB; only its SHA-256 hash is persisted in the quote.
- Every provider reservation must match a pre-existing approval whose maximum is at least the quote and whose expiry is still valid. The resolver also checks exact owner/project/provider/model/node/request-hash/currency scope, enabled policy, per-job ceiling, current spend ceiling and rolling 24-hour request limit. When rate-card evidence is supplied, the immutable quote stores its version, source fingerprint, effective dates, cost dimensions, minimum charge and reconciled total inside the quote hash. The atomic admission function rechecks and consumes the approval under lock.
- The quote expiry is the earliest of the service TTL and the matched approval expiries.
- Provider amounts use integer micro-USD arithmetic; customer credits are calculated by the injected server policy.
- The quote hash binds the snapshot, provider request hashes, approval IDs, amounts, and expiry.
- Missing approvals, invalid estimates, expired approvals, or an invalid credit policy reject the entire quote before durable admission.

## Still required before dispatch

The application host must provide a real provider estimator registry, a secure resolver for the private provider-budget approval ledger, a verified credit conversion policy, and the separate worker settlement/evidence resolver. Until those services are connected and staging readiness passes, the workflow API and worker remain fail-closed. No hosted migrations, deployments, or provider calls are performed by this module.
