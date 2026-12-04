# Batch 169 — least-privilege Neon queue RPCs

**Scope:** isolated Executive Visuals staging code and disposable PostgreSQL CI only.

## Live finding

The connected Neon staging branch has separate API and worker logins. Both are intentionally denied direct access to queue tables, and neither login has BYPASSRLS. The application queue adapter nevertheless issued direct reads against jobs and job_events for customer job status, event history and worker cancellation polling. Testing with the actual API and worker logins returned permission denied for table jobs.

This is a real application integration blocker, not a reason to grant broad table privileges or make either login an RLS-bypass role.

## Change

Migration 0010_tenant_scoped_queue_read_rpcs.sql adds:

- get_owned_job_v1(job_id, owner_id): returns a job only when both identifiers match.
- list_owned_job_events_v1(job_id, owner_id, limit): joins the parent job and verifies both job and event ownership.
- get_job_cancellation_requested_v1(job_id, worker_id, lease_token): returns a boolean only for the current unexpired worker lease.
- A narrow API execute grant for the existing idempotent enqueue_job_v1 RPC.

All functions are SECURITY DEFINER with an empty search path and schema-qualified relations. Execute is revoked from PUBLIC and granted only to the dedicated API or worker login. No table grants, browser-role grants, or BYPASSRLS privileges are added.

The queue adapter now uses these RPCs instead of direct table SELECT statements.

## Verification

The PostgreSQL 17 and 18 CI workflow applies migration 0010 to disposable databases and checks:

- API and worker execute privileges are limited to their intended RPCs.
- Neither login receives direct SELECT on jobs or job_events.
- Owner-scoped status and event reads are callable.
- Worker cancellation polling is lease-scoped.
- Existing queue lifecycle, replay and lease-fencing tests continue to run.

## Explicit remaining blockers

This batch does not release Neon dispatch or provider execution. The multi-shot approval repository still performs direct SQL table operations using the API login and needs its own scoped RPC bridge. Private-storage live round-trip, two-customer API isolation and full hosted worker readiness remain separate acceptance gates.

No Neon staging migration is applied by this code change. No Render variables, provider credentials, billing settings, production database or production service are changed.