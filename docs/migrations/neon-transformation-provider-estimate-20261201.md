# Batch 200 — Provider estimate fencing

Date: 2026-12-01

## Purpose

Record the provider's own task estimate as a second cost-control signal before polling, output ingestion, QA publication, or customer delivery.

## Runway contract

The Runway task-create response includes `estimatedCost.credits`. One Runway API credit is USD $0.01. The estimate is not the final billed amount; actual task charges and refunds still require authoritative task-level reconciliation.

The linked-workspace usage endpoint used by this integration is Enterprise-only. A project without that entitlement and an authorized linked workspace must fail closed; API-project aggregate usage is not a substitute for per-task workspace billing evidence.

## Implementation

- Aleph 2.0 task submission now preserves `estimatedCost.credits`.
- Credits are converted to integer USD micros (10,000 micros per credit).
- A new lease-fenced Neon RPC records the provider estimate against the exact submitted transformation task.
- The transformation executor refuses to poll, download, QA, publish, or settle when the estimate is missing, malformed, or exceeds the approved provider budget.
- For missing or over-budget estimates, the worker requests provider cancellation and quarantines the job for operator reconciliation.
- Cancellation is best-effort only. Runway documents that a running task may not be refunded and that cancellation does not guarantee the generation stops. The system therefore never treats a cancellation response as proof of a refund or zero provider cost.
- Generic providers that do not supply a task estimate are unchanged; adapters may explicitly require this control.

## Migration

`0021_transformation_provider_estimate_fencing.sql` is source-controlled only. It adds the estimate evidence column and a worker-only RPC. It has not been applied to any Neon branch.

## Verification

The batch adds tests for estimate capture, integer conversion, durable lease-bound recording, missing-estimate quarantine, over-budget quarantine, cancellation authorization, and prevention of downstream polling/publication.

## Safety

No production deployment, database migration, provider generation, customer charge, or paid infrastructure provisioning was performed.
