# Workflow executor PostgreSQL cutover audit — 2026-11-30

## Decision

The lease-fenced PostgreSQL state RPCs are implemented and their migration is exercised by a disposable PostgreSQL 16 CI service. The application workflow execution path is **not yet PostgreSQL-backed**. Do not enable a runtime flag, apply the migration to canonical staging, merge this stack, or deploy it as a cutover until the work below is complete.

This audit records the remaining integration boundary from the current application source. It is deliberately fail-closed and does not authorize a deployment.

## Verified source-level dependencies

### 1. The API's workflow lifecycle remains SQLite-backed

In `server/index.mjs`, the workflow routes still use the local database for:

- Creating a workflow run and its node rows.
- Creating the `workflow.execute` job and queue event.
- Listing workflow runs and their node results.
- Loading a run for approval and locating the waiting approval node.
- Updating the approval node, re-queuing the run, and inserting another local job.
- Reading workflow state after a worker result.

These operations must move as a coherent transaction boundary. Moving only enqueue or only status reads would create two competing sources of truth.

### 2. The workflow executor is directly coupled to SQLite

`server/workflow-executor.mjs` currently receives a synchronous SQLite `db` handle. It directly reads and writes:

- `workflow_runs`: load snapshot, set running/blocked/awaiting-approval/cancelled/failed/completed.
- `workflow_node_runs`: load prior node outputs, persist attempts, inputs, outputs, errors, skipped and completed states.
- `jobs`: observe cancellation while a workflow is running.
- `project_workspace_documents`: load workspace state and timeline/project context.

The executor has synchronous `.prepare(...).get/all/run` calls, so swapping in an HTTP/PostgREST repository is not a drop-in connection-string change. It needs an explicit asynchronous repository contract and a deliberate conversion of every read/write path.

### 3. Execution depends on more than workflow-state tables

The same executor imports and calls local database helpers:

- `getAccessibleAsset` for owner-scoped source, reference, editable and export assets.
- `recordModelUsage` for provider/model/capability usage accounting.
- Project/workspace and timeline context used by nodes.
- Existing provider, media and rendering services that publish or retrieve private assets.

A PostgreSQL workflow row alone is not enough. The asset repository, private storage handoff, authorization checks, usage ledger, and credit settlement must share the same durable job/run identity and tenant scope.

### 4. The current cloud worker does not replace the local workflow executor

`server/cloud-worker-process.mjs` constructs a separate cloud queue and provider/media worker composition. The API's `workflow.execute` path in `server/index.mjs` still dispatches to `executeWorkflowRun` and its local SQLite queue. Therefore, the existence of a cloud worker or Neon queue does not prove that application workflow runs are executed from PostgreSQL.

## Required implementation batch before activation

1. Define an asynchronous workflow repository contract for create/enqueue, load snapshot, list runs/nodes, transition run/node state, approval/requeue, cancellation, and recovery.
2. Implement the contract against the private `executive_visuals` PostgreSQL schema. All writes must use transactions/RPCs, idempotency keys and the current worker lease token.
3. Convert `executeWorkflowRun` to use the asynchronous contract for every run/node/job/workspace read and write. Do not retain SQLite fallbacks or dual-write state.
4. Add PostgreSQL repositories for asset metadata/access, workspace/timeline reads, and model-usage/cost ledger writes. Keep actual media bytes in the configured private object store; never store public URLs as a substitute for private authorization.
5. Move workflow creation, approval, run listing/status, cancellation and recovery routes onto the same PostgreSQL repository. Preserve owner/project authorization and audit history.
6. Connect the real workflow worker to the durable queue, including lease heartbeat, cancellation, retry, expired-lease recovery, terminal finalization and stale-worker fencing.
7. Verify provider spend/credit reservation, settlement and refund/release are tied to the same active job lease before any billable provider request or private output publication.
8. Run disposable-PostgreSQL end-to-end tests covering every node family, approvals, provider failures, retries, worker death, duplicate delivery, lease expiry, cancellation, private asset handoff, tenant isolation, usage ledger and idempotent credit settlement.
9. Perform staging data reconciliation only from a verified WAL-consistent SQLite backup. Require integrity checks, foreign-key checks, keyed per-table fingerprints, source/target count reconciliation and a tested restore.
10. Run staging acceptance on the canonical staging service, then require an explicit owner-approved cutover window. Production is a separate future change and is not authorized by this audit.

## Data preservation constraint

The known canonical staging Render web service is on the Free plan. Render documents that its filesystem is ephemeral and local SQLite files are lost on redeploy, restart or spin-down; Free web services do not have shell/SSH access. No local SQLite backup was found on the user's Windows machine. A source export endpoint added in PR #948 cannot recover an ephemeral file after the runtime containing it has already been replaced.

Do not deploy a new export route to the same service as a way to retrieve the old file: deployment itself can replace the runtime and erase the source before the route runs. If no earlier backup exists, treat historical SQLite data as unavailable unless Render support can independently confirm a recovery path. Do not invent a recovered backup or silently accept data loss.

## Current verified status

- PR #948: guarded source inventory/backup/export foundation and additive repository/schema work; draft, unmerged.
- PR #950: workflow graph identity/hash parity fix; draft, unmerged.
- PR #952: lease-fenced run/node transition RPCs and repository adapter; draft, unmerged.
- PR #952's PostgreSQL 16 integration, repository contract, quality, billing quality and financial intelligence workflows passed at commit `9ad016bfcfd80db5f5f00aeb2c7a1215829fcccb`.
- The SQL integration proves the transition primitives, not end-to-end workflow execution.
- No staging database migration, feature-flag activation, Render deployment/restart, production change or paid resource is authorized by this audit.
