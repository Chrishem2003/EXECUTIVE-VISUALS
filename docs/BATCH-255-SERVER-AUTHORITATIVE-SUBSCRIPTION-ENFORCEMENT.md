# Batch 255 — server-authoritative subscription enforcement at generation dispatch

## Scope

This batch closes a critical authorization gap at the existing Neon staging approval/queue boundary and the legacy cloud-video dispatch composition. It reuses the existing subscription entitlement reader, subscription snapshots, Neon approval repository, durable queue and credit-reservation flow. It does not create a new billing ledger or queue.

## Enforced before a new dispatch

- A trusted Supabase service-role reader resolves the account's active subscription from server-side `customer_subscriptions` data.
- Missing, expired, ambiguous or unreadable subscription state fails closed.
- The `features.videoGeneration` entitlement must be explicitly true.
- Every saved approval shot must name a provider and model included in the active plan's `providers` and `models` entitlement arrays.
- Quote-bound workflow-node dispatch checks the server-resolved subscription against the adapter's provider/model contract before enqueue.
- No browser-supplied entitlement, plan or credit claim is accepted.
- A consumed approval replay remains idempotent and does not re-check the subscription or create another reservation.
- Subscription verification is mandatory whenever the legacy cloud generation dispatch feature is enabled; the old optional environment switch cannot disable it.
- The entitlement snapshot is read once per submission and reused for every shot.

## Failure behavior

A missing capability returns 403. An ambiguous subscription returns 409. A subscription lookup outage returns 503. All failures happen before Neon registration or queue enqueue; the response confirms no provider request was submitted.

## Explicitly not claimed complete

This batch does not yet implement atomic concurrent-job, project-count, storage-quota, daily-spend or team-seat enforcement. Those require transactional enforcement at the relevant database/queue boundaries, not a browser check or a race-prone API preflight. Monthly grants, lifecycle transitions, sandbox checkout/webhook acceptance and customer-facing entitlement displays also remain separate acceptance items.

## Safety

- Feature branch only; no merge or deployment.
- No database migration, database write, customer credit grant, provider call, live checkout, environment-variable mutation or production resource change.
- Existing staging remains isolated. Production Render auto-deploy is still a release blocker.
- Full acceptance requires exact-head Financial Intelligence, Billing, Neon PostgreSQL and Quality Checks, followed by isolated staging verification.
