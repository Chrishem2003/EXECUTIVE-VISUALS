# Batch 255 — server-authoritative subscription enforcement at generation dispatch

## Scope

This branch consolidates two related but distinct subscription controls:

1. Generation entitlement enforcement at the existing Neon staging approval/queue boundary and the legacy cloud-video dispatch composition.
2. Account-wide agency team-seat enforcement, including an additive PostgreSQL migration, database trigger, owner-scoped summary RPC, API/UI wiring and disposable PostgreSQL integration coverage.

It reuses the existing subscription entitlement reader, subscription snapshots, Neon approval repository, durable queue and credit-reservation flow. It does not create a new billing ledger or queue.

## Generation entitlement enforcement

Before a new dispatch:

- A trusted Supabase service-role reader resolves the account's active subscription from server-side `customer_subscriptions` data.
- Missing, expired, ambiguous or unreadable subscription state fails closed.
- The `features.videoGeneration` entitlement must be explicitly true.
- Every saved approval shot must name a provider and model included in the active plan's `providers` and `models` entitlement arrays.
- Quote-bound workflow-node dispatch checks the server-resolved subscription against the adapter's provider/model contract before enqueue.
- No browser-supplied entitlement, plan or credit claim is accepted.
- A consumed approval replay remains idempotent and does not re-check the subscription or create another reservation.
- Subscription verification is mandatory whenever the legacy cloud generation dispatch feature is enabled; the old optional environment switch cannot disable it.
- The entitlement snapshot is read once per submission and reused for every shot.

Failure behavior: a missing capability returns 403; an ambiguous subscription returns 409; a subscription lookup outage returns 503. All failures happen before Neon registration or queue enqueue, and no provider request is submitted.

## Account-wide agency team seats

The branch includes additive migration `supabase/migrations/20261122123000_project_team_seat_entitlements.sql` and disposable PostgreSQL integration `scripts/project-team-seat-entitlements-postgres-integration.sql`.

- The account owner consumes one seat.
- Each distinct collaborator across all projects owned by the account consumes one additional seat; the same collaborator in multiple projects counts once.
- A database trigger enforces the limit on membership writes, including writes that bypass the HTTP endpoint.
- The trigger locks the single active subscription row before counting account members, serializing concurrent additions across projects.
- Missing, malformed, expired or ambiguous active/trialing subscription entitlements fail closed.
- An owner-scoped summary RPC returns the seat limit, used seats and available seats.
- The project team API and UI expose capacity and fail-closed states.
- Team membership does not grant generation permission, credits or spend-limit exemptions.

The migration and its integration test are currently exercised in disposable PostgreSQL CI. They have not been applied to hosted staging or production. Before hosted staging acceptance, verify migration ordering and rollback against a disposable copy of the canonical staging schema and test the seat fixtures against the current subscription snapshots.

## Explicitly not complete in this branch

- Atomic concurrent-job, project-count, storage-quota and daily-spend enforcement remain separate controls.
- Monthly subscription grant lifecycle and renewal/reconciliation are not completed by this branch.
- Payment-provider sandbox checkout/webhook acceptance is separate.
- Customer-facing entitlement display and complete live staging dispatch acceptance remain outstanding.
- This branch does not complete the authoritative workflow executor/database cutover tracked by issue #953.

## Validation and release safety

- Exact-head CI must pass for Financial Intelligence, Billing self-service, Neon PostgreSQL integration, release integration, remediation, Google Drive recovery and Quality Checks.
- Disposable PostgreSQL tests are not evidence that the hosted staging migration has been accepted.
- Verify the migration against the canonical staging schema in an isolated/disposable database before requesting hosted staging approval.
- No hosted database migration, database write, customer credit grant, provider call, live checkout, environment-variable mutation, production resource change, merge or deployment is included.
- Keep production untouched. The canonical staging service remains isolated, and production Render auto-deploy remains a release blocker.
