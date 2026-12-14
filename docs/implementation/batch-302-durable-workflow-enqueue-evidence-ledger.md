# Batch 302 — Durable workflow enqueue, workspace metadata and evidence ledger

## Delivered
- Supabase/PostgreSQL workspace-document repository with optimistic revision checks and bounded JSON payloads.
- Supabase/PostgreSQL workflow metadata repository with tenant-scoped reads, project authorization and revision-checked updates.
- Atomic workflow enqueue RPC: creates the queue job, workflow run, initial node states and job event in one transaction.
- Idempotent workflow enqueue replay and conflict detection.
- Append-only evidence ledger with source-asset SHA-256 binding, owner/project authorization, review workflow and durable evidence events.
- RLS policies and service-role-only RPC grants for the new evidence and enqueue schema.

## Verification
The dedicated CI job creates a disposable PostgreSQL 16 schema, applies the three migrations, and runs real SQL assertions for workflow enqueue/replay/conflict, ownership rejection, evidence source integrity, evidence replay, review and event history. Repository tests cover PostgREST contracts, tenant scope, revision conflicts, payload limits and credential handling.

## Integration boundary
These are durable PostgreSQL repositories and RPCs. They do not yet replace the active SQLite-backed workflow HTTP routes, workspace state or executor. No dual-write, live migration, customer data import or worker activation is performed by this batch.

## Safety
- Live Supabase schema is not changed by CI.
- Migrations run only against disposable CI PostgreSQL.
- No customer data, production service, provider credentials, billing or paid infrastructure is modified.
