# Batch 208 — Operator recovery control plane

## Purpose

Batches 204–207 created durable, two-person operator review records and lease-fenced worker actions. Batch 208 makes those controls operable through the authenticated application rather than requiring direct database access.

## API

The admin API exposes three operations under `/api/admin/operations/transformation-reviews`:

- `GET /candidates` lists ambiguous, unreviewed provider submissions with owner/project/job/task context and bounded results.
- `GET` lists pending, approved or rejected review records with a bounded result limit.
- `POST` opens a review for either `provider_task_found` or `provider_absence_confirmed`, with evidence type, reference, SHA-256 digest and rationale. The database rejects absence reviews unless the original receipt is `unknown` and the task is `submission_unknown`.
- `POST /:reviewId/decision` records an independent approval or rejection with its own evidence reference, digest and rationale.

Actor identity always comes from the authenticated Supabase session. The request body cannot choose an actor ID.

## Authorization

Every operation requires:
- The existing verified platform-administrator identity.
- A current owner AAL2 session.
- A request-scoped authorization callback bound to that exact authenticated actor and operation.
- A ready Neon review repository using the API database role.

The API role can execute only the open, decide and list RPCs. It cannot directly read or mutate review tables, and the worker role cannot execute the operator-facing review RPCs.

## Database hardening

Migration `0027_operator_review_api_search_path_hardening.sql` pins the operator review RPCs, and `0028_operator_review_candidate_discovery.sql` adds API-only candidate discovery and stricter absence-review eligibility. The migrations pin the security-definer review RPCs to `pg_catalog,executive_visuals,pg_temp`. The disposable PostgreSQL integration verifies the API grants, worker denial, absence of public EXECUTE, and the pinned search paths.

## Worker handoff

The API only creates immutable review records and decisions. It never calls a provider, releases credits, or performs reconciliation itself. The dedicated worker continues to own all lease-fenced reconciliation and settlement actions from Batches 206–207.

## Migration

`0027_operator_review_api_search_path_hardening.sql` and `0028_operator_review_candidate_discovery.sql` are source-controlled only. Neither has been applied to any database. Apply only to isolated Neon staging after explicit approval.
