# Batch 181 — PostgreSQL workflow run read repository

## Delivered

Extends the existing `createCloudWorkflowRunRepository` with two server-side read operations:

- `list({ workflowId, ownerId, projectId, limit })` returns a bounded, newest-first run history for a personal workflow or an authorized project workflow.
- `get({ runId, ownerId, projectId, includeNodes })` returns a single run snapshot and, when requested, its node execution evidence.

The implementation uses the existing private `executive_visuals` Supabase schema profile and the existing server-only credential resolver. It does not introduce a browser credential path.

## Security and correctness properties

- Personal workflow reads are filtered by both run ID/workflow ID and owner ID.
- Project reads require the supplied authorization callback to approve the `read` action before any database query.
- Project reads are constrained by project ID; personal reads are constrained by owner ID.
- Returned rows are checked again against the requested tenant scope. A database response outside that scope fails closed.
- Run history is bounded to 1–100 rows; default is 50.
- Detail reads fetch node state only after the parent run has been found within the authorized scope.
- Query responses are bounded to 4 MiB, malformed payloads and timeouts are surfaced as stable repository errors, and redirects are rejected.
- Read operations do not mutate workflow, queue, credit, or financial state.

## Verification

Run:

```sh
npm run verify:cloud-workflow-runs
```

The test suite covers personal and project scoping, authorization denial, list bounds, out-of-scope row rejection, missing runs, node state mapping, and the existing atomic enqueue contract.

## Explicit boundary — not a cutover

This batch adds the durable PostgreSQL read-side repository primitives only. The current API workflow routes and `executeWorkflowRun` remain SQLite-coupled until the remaining async contract is implemented and integrated as one source-of-truth change.

It does not wire these methods into live routes, change runtime selection, dual-write, migrate data, activate a feature flag, or deploy anything. Approval/requeue, cancellation, worker recovery, workspace/timeline reads, asset authorization, usage/credit accounting and the complete async executor conversion remain open work tracked by issue #953.

## Supabase API contract

The repository uses PostgREST GET requests with `Accept-Profile: executive_visuals` to address the custom schema, consistent with the current Supabase custom-schema guidance:
https://supabase.com/docs/guides/api/using-custom-schemas

## Safety

- No live database calls are made by unit tests.
- No secrets or credentials are added.
- No migration is added or applied.
- No Render service, production deployment, paid resource or billing configuration is changed.
- No SQLite data is deleted or overwritten.
