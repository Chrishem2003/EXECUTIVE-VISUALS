# Batch 394 — deferred dubbing execution and workflow financial finalization

Batch 393 introduced the durable provider task, signed webhook inbox and
completion worker. This batch connects those pieces to the workflow worker's
existing deferred-node lifecycle so a queued provider project is not mistaken
for a completed workflow node.

## Deferred workflow node

When `audio.dubbing.create` submits a new provider project, the node executor
persists a `submissionState=submitted` checkpoint and throws the existing
`WORKFLOW_NODE_DEFERRED` signal with a bounded retry interval. The workflow
worker leaves the node pending and defers the job rather than completing the
run or finalizing its provider budget.

On a later attempt, the adapter looks up the immutable run/node task before any
provider POST. A pending task remains deferred. A completed task replays the
private audio asset and its authoritative cost evidence into the node output.
A reconciliation-required task blocks rather than resubmitting.

The adapter calls the node checkpoint callback after its durable pre-submission
journal is confirmed but before the network request. Synchronous speech and
sound-effect operations also persist a `submitting` checkpoint before the
provider call and a completed receipt after private publication.

## Cancellation behavior

The workflow worker now treats both video submissions and dubbing submissions
as pending provider work. A cancellation request does not abandon an ambiguous
or submitted dubbing project. The worker continues reconciliation until the
task reaches a terminal state; it only finalizes cancellation after the
provider submission is completed or otherwise safely reconciled.

## Financial evidence

Migration `0024_workflow_dubbing_settlement_evidence.sql` stores the actual
provider amount, currency, evidence type, evidence ID, evidence reference and
provider task ID on the tenant-scoped dubbing task. Completed tasks must carry
valid USD evidence within the approved maximum. Legacy completed tasks without
evidence are moved to reconciliation rather than being treated as paid.

The workflow financial evidence resolver can recover completed dubbing evidence
from the durable task row when the node checkpoint lags. It does not infer
zero-cost/no-submission for a pending or ambiguous dubbing task. The workflow
financial settlement resolver remains the final workflow-level authority.

## Provider operation checkpoints

- TTS and sound-effect nodes require a durable checkpoint callback before any
  provider execution.
- The provider adapter persists a pre-submission intent after quote and
  authorization checks, before sending the provider request.
- Completed audio results carry a provider task/request identity and cost
  evidence required by the workflow financial resolver.
- A provider error after the pre-submission checkpoint remains unresolved and
  cannot be silently treated as no submission.

## Safety

Migration 0024 is source-controlled only and has not been applied to Neon.
No real ElevenLabs calls, paid generations, hosted migrations or deployments
were made. Staging provider spending remains disabled pending rate-card,
reservation and callback verification.
