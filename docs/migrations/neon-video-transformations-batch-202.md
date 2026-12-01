# Batch 202 — Durable transformation provider-submission identity

## Scope

This migration and worker integration add a one-time durable submission intent for each transformation task. It binds the local job/task to a provider, model, idempotency key and non-PII Runway usage tag before the provider request is dispatched.

## State machine

- `dispatching`: immutable intent committed before the external POST. Any process restart while in this state is ambiguous and must not repeat the POST.
- `submitted`: exact provider task ID and acceptance timestamp are durably bound to the intent.
- `unknown`: provider may have accepted the request but no trustworthy task receipt was persisted. Quarantine for operator reconciliation.
- `rejected`: provider definitively rejected the request before creating a task. This is distinct from timeout or network ambiguity.

The unique job, task, usage-tag and provider/task constraints prevent accidental tag reuse and provider-task rebinding. Provider/task receipt registration also takes a transaction-scoped advisory lock keyed by provider plus provider task ID before checking for collisions, so concurrent callbacks cannot both pass an empty collision lookup and race into the unique index. The usage tag is `evjob:<job-uuid>`, contains no customer PII, and is only a reconciliation dimension. It is not a transaction ID or proof of per-task cost.

## Runtime contract

1. The worker reserves credits and persists the transformation task.
2. It moves the task to `submitting`.
3. It calls the worker-only `begin_video_transformation_submission_v1` RPC. Only a newly inserted `dispatching` receipt authorizes the provider POST.
4. The Runway adapter sends the returned tag as `X-Runway-Tags`.
5. After the provider responds, the exact provider task ID is persisted with `record_video_transformation_provider_receipt_v1` before the task is advanced to `submitted`.
6. Ambiguous outcomes are marked `unknown`; definite rejections are marked `rejected`. Neither can be silently replayed as a new provider request.

A crash after the provider task receipt is committed but before the task row advances is recovered automatically: the next lease-fenced reservation reads the immutable receipt, checks that no conflict rows exist, and advances the task with the exact provider task ID. A crash after intent creation but before a provider receipt is committed can conservatively leave the task in `dispatching` or `unknown`. This is intentional: safety wins over automatic retry. The operator must establish that no provider task was created before any new billable attempt is authorized. A new attempt must have a new durable task and tag.

## Financial evidence

Runway's `POST /v1/organization/usage` returns daily/model aggregates. Tag filtering and grouping do not turn those aggregates into per-task transaction rows. A generation with multiple tags is counted in each tag bucket, and reporting is hourly. Task-level terminal provider cost remains the source of truth for individual settlement; aggregate usage is a secondary variance signal only.

## Safety and rollout

- Source-controlled migration only; no automatic application to any database.
- No provider calls, production changes, paid infrastructure, or secret updates.
- Apply only to disposable CI PostgreSQL until explicit isolated-staging approval.
- Direct table access remains denied; RPCs are executable only by `executive_visuals_worker_login`.
- Validate with `server/tests/neon-video-transformation-submission-migration.test.mjs`, repository/worker tests and PostgreSQL schema verification.


## Runway cost-evidence boundary

The official Runway task-detail example documents `estimatedCost.credits`; it does not guarantee a terminal per-task `cost.credits` field. The task-cost resolver accepts only an explicit, non-negative integer `cost.credits` on the exact terminal task receipt. If that field is absent, settlement remains unresolved. It never promotes `estimatedCost` or organization usage aggregates into `actualCostMicros`.

The API-project `POST /v1/organization/usage` endpoint is a secondary reconciliation signal only: it reports daily/model totals, updates hourly, and tag buckets can count a multi-tag generation in more than one bucket. Even with a unique DB-issued job tag and one local submission receipt, this endpoint is not a per-task transaction ledger. Preserve its granularity in evidence and use it for variance investigation, not task settlement.
