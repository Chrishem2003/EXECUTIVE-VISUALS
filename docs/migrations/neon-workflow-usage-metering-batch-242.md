# Batch 242 — Lease-fenced workflow usage metering

## Objective

Create a durable, append-only record of provider-reported usage for Neon workflow nodes. Usage must be recorded under the active workflow job lease before the node output checkpoint can be marked complete.

## Implementation

- Add `executive_visuals.workflow_usage_events` and worker-only `record_workflow_usage_v1`.
- Bind every event to the workflow job, run, node, owner, project, provider, model and capability.
- Require the active job lease token, worker identity, non-expired lease, matching run, and a node currently in `running` state.
- Enforce a stable idempotency key and reject payload conflicts on replay.
- Store bounded token/character/duration/cost metrics, currency, pricing revision and small evidence metadata. Raw prompts, credentials and arbitrary payload keys are rejected.
- Make the usage table append-only and deny direct table access to both runtime roles.
- Grant only the worker role permission to record usage; API and worker privileges remain distinct.
- Have the worker persist a returned `usage` object before checkpointing the node output, then remove metering metadata from downstream node output.
- Gate workflow worker startup and dispatch readiness on the usage ledger migration and role privilege.

## Important accounting boundary

This is usage metering, not full provider-cost reconciliation or customer-credit settlement. It records usage reported by an injected node adapter. It does not prove that every provider call emits usage, verify provider invoices, calculate final margins, reserve customer credits, or settle/refund balances. The existing `WORKFLOW_USAGE_SETTLEMENT_NOT_PORTED` blocker remains until that separate transaction chain is implemented and accepted.

## Verification

- Repository unit tests validate metric bounds, token reconciliation, idempotency arguments and role/readiness contract.
- Worker tests verify usage is recorded before node output completion and fail closed when the ledger adapter is missing.
- Migration contract tests verify append-only protection, worker-only RPC access and lease checks.
- The migration is source-controlled only; it is not applied to the connected Neon branch by this PR.

## Safety

No live migration, staging deploy, production change, secret modification, paid resource, merge, or destructive data operation.
