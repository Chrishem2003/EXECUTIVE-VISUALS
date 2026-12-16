# Batch 182 — Tenant-scoped workflow audit history

## Delivered

Adds a server-side `createCloudWorkflowAuditRepository` with `listRunEvents({ runId, ownerId, projectId, limit })`.

The repository resolves the parent workflow run first, then reads its queue/job event history. It does not accept a caller-supplied job ID, so the run-to-job relationship is always established from the authorized PostgreSQL workflow run.

## Security and correctness

- Personal run lookup is constrained by both run ID and owner ID.
- Project lookup requires the existing authorization callback to approve `read` before any database request.
- Project run lookup is constrained by project ID and the returned parent row is rechecked against owner and project.
- Event lookup is constrained by both the resolved job ID and owner ID.
- Returned events are rechecked against the resolved job/owner pair and structurally validated.
- Event history is bounded to 1–100 rows (default 50) and ordered newest-first by timestamp and event ID.
- Responses are limited to 2 MiB; redirects are rejected; malformed payloads, database failures and timeouts have stable errors.
- Uses only server-side Supabase credentials and the private `executive_visuals` schema.

## Database performance

Adds an idempotent index on `job_events(job_id, owner_id, created_at DESC, id DESC)` for the bounded audit history query.

## Verification

```sh
npm run verify:cloud-workflow-audit
```

Tests use mocked PostgREST responses. No live database, worker, provider or customer asset is accessed.

## Integration boundary

This PR adds an audit repository primitive only. It does not expose an HTTP route, change the workflow executor, alter approval/cancellation behavior, switch the active queue, or claim PostgreSQL cutover completion. The SQLite-backed executor, asset authorization and model-usage paths remain open under issue #953.

## Safety

- Migration file only; it has not been applied to staging or production.
- No credentials or secrets added.
- No deployment, service configuration, billing, paid infrastructure or production change.
- No historical SQLite data is modified or deleted.
- PR is stacked on #967, which itself is stacked on the lease-fenced state foundation #952.
