# Batch 463 — PostgreSQL workflow definition API hardening

## Scope

The existing core PostgreSQL runtime repository already supported workflow reads and optimistic updates, but its HTTP API exposed only project-scoped list/create and run admission/read routes. It did not expose workflow detail reads or revision-safe updates, and create requests did not run the shared workflow graph validator before persistence.

## Implementation

- Add authenticated `GET /api/core-postgres/workflows/:workflowId`.
- Add authenticated `PUT /api/core-postgres/workflows/:workflowId` with mandatory positive `expectedRevision`.
- Reuse `validateWorkflowGraph` before both create and update persistence.
- Return structured `WORKFLOW_GRAPH_INVALID` diagnostics without writing invalid graphs.
- Delegate revision conflicts to the repository's optimistic revision check and existing 409 mapping.
- Keep the PostgreSQL workflow execution admission gate disabled; this batch does not enable the worker or change the canonical Supabase/Neon workflow execution path.

## Regression coverage

- Invalid graph is rejected before repository create.
- Detail read returns the persisted revision.
- Successful update increments the expected revision.
- Missing revision is rejected before repository update.

## Release boundary

This is an additive API capability on the isolated integration branch. It does not alter database schema, apply migrations, change deployment configuration, activate provider spending, or enable production execution. It must pass the full exact-head CI suite and remain behind the existing staging/production release gates.
