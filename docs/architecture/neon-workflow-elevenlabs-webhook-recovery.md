# Batch 393 — workflow-native dubbing tasks and webhook recovery

This batch connects the Batch 391 provider adapter and Batch 392 completion
lifecycle to the current Neon workflow financial model. It does not reuse the
older `provider_audio_submissions` schema from the separate Batch 184–188
branch; this workflow line uses the existing `workflow_runs`,
`workflow_assets`, and `workflow_provider_budget_reservations` records.

## Durable task registration

The new `workflow_dubbing_tasks` table binds each provider project/language
target to the immutable workflow run, job, node, owner, project, verified source
asset, and exact reserved ElevenLabs provider-budget row. Registration is only
available through a narrow SECURITY DEFINER RPC. Direct API and worker table
privileges are revoked.

The task row records the source duration, source/target languages, request hash,
approved USD maximum, original financial reservation, provider-issued project
and language IDs, completion lease, output checkpoints, private output asset
IDs, transcript revision and reconciliation state.

A workflow-node lookup RPC returns an existing task before provider submission.
A retry with the same immutable node and request reuses its existing project;
a conflicting request or a task requiring financial reconciliation cannot
create a duplicate provider project.

## Webhook inbox

The receiver verifies the ElevenLabs HMAC signature and timestamp tolerance
against the raw request body. It strips signed download URLs and arbitrary
provider payload data before persistence.

The database inbox:
- maps each webhook to registered owner/project-scoped language tasks;
- fans project-level events out to the corresponding language targets;
- deduplicates the same provider event per language target;
- claims work with a renewable worker lease and fencing token;
- supports bounded retry backoff and terminal reconciliation state.

The worker fetches current provider status through the authenticated API. A
webhook is only a notification, never proof that output bytes or settlement are
complete. The worker downloads, privately ingests, checkpoints and settles
outputs through the Batch 392 lifecycle.

## Runtime composition

When `workflowAudioAdapterOptions` is supplied, the Neon staging runtime
composes the task repository and the completion lifecycle. Private audio and
subtitle publication reuse the injected private asset publisher. The webhook
receiver is exposed only when `ELEVENLABS_DUBBING_WEBHOOK_SECRET` is present.

The webhook worker is not started automatically. It requires the explicit
`workflowDubbingWebhookWorkerEnabled=true` option, a complete lease-fenced
adapter, a worker identity, and successful readiness checks. Start and stop are
explicit runtime operations.

## Migration

`0022_workflow_elevenlabs_dubbing_tasks.sql` is source-controlled only.
It has not been applied to Neon, staging or production. Apply only after
reviewing the exact isolated staging branch identity and obtaining separate
approval.

## Operational guardrails

- Dubbing project creation retains the original reservation until completion
  reconciliation; it does not settle the same reservation twice.
- Provider failure, stale transcript output, missing cost evidence or lost
  leases do not automatically release credits or resubmit a provider task.
- Signed output URLs are downloaded server-side and never persisted as assets.
- No provider spending flag, credential, hosted migration or worker deployment
  is enabled by this batch.


## Bounded recovery drain

The worker exposes `drainPending({ maxEvents })` as an explicit bounded recovery
operation. It repeatedly calls the existing atomic inbox claim function, which
selects due queued events and reclaims expired `processing` leases using
`FOR UPDATE SKIP LOCKED`. The drain accepts 1–100 claims per invocation,
stops when the queue is idle, and stops immediately when a lease is lost. It
does not run a background timer, start automatically, bypass claim tokens, or
create provider tasks. Each claimed event still passes through the ordinary
lease-fenced completion lifecycle.
