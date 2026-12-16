# Neon workflow provider-operation journal

## Purpose

Synchronous provider calls must have a durable submission record independent of the in-memory worker process. A timeout, deploy, lease loss or crash after provider submission must never turn into an automatic second billable request.

Migration `0026_workflow_provider_operation_journal.sql` adds a worker-only journal keyed by workflow run, node, provider and operation. The journal is bound to the original immutable provider request hash and the exact active USD budget reservation/approval.

## State machine

- `new`: the approved request is admitted and journaled; no provider call has started.
- `submitting`: the worker persisted its pre-submission marker. A crash here is ambiguous and must be reconciled.
- `submitted`: the provider response receipt and structured billable usage are durably recorded.
- `completed`: private output asset and authoritative provider-task cost evidence are stored with the operation result.
- `reconciliation_required`: a prior submission cannot be safely replayed automatically.

The admission RPC checks the workflow run/job/tenant scope, the exact request hash, an unexpired approval, and the matching reserved provider budget. The worker can only transition the operation forward; the API role cannot execute the journal RPCs or read/write the table directly.

## RPC and repository contract

The repository exposes:
- `beginOperation`
- `markSubmitting`
- `recordSubmission`
- `completeOperation`
- `getOperation`
- `checkReadiness`

No raw table grants are issued. All SQL RPCs are SECURITY DEFINER functions with a fixed `search_path`. Only `executive_visuals_worker_login` receives EXECUTE.

## CI and migration acceptance

The Neon workflow execution integration workflow now runs on pull requests that touch the workflow runtime, migrations, SQL integration scripts, tests or package verification gate. The disposable PostgreSQL migration sequence includes migration 0025 (HeyGen translation tasks) and migration 0026 (provider-operation journal), then verifies the translation schema, provider-operation RPC set and API/worker privilege boundary.

This is source-controlled implementation and disposable-CI verification only. It does not apply migration 0026 to hosted staging or production. Hosted migration application still requires explicit staging approval and successful backup/restore readiness.

## Runtime readiness

The Neon staging runtime exposes the provider-operation repository and reports its migration/RPC readiness separately. A registered ElevenLabs adapter is not advertised as executable until this journal is ready. The check does not mutate the database or apply migrations.
