# Batch 407 — Campaign-to-cash lifecycle contract

**Status:** implementation contract and acceptance plan; not a production release.
**Parent:** Batch 406 research-import and CI hardening.
**Environment:** staging-first; production, existing resources and paid provider credentials remain untouched.
**Safety:** this contract does not authorize provider execution, credit reservation/deduction, payments, refunds, campaign publication, database migrations, infrastructure changes or production deployment.

## Why this batch exists

The campaign intelligence API currently supports campaign creation against a pinned approved Creative DNA version, variant matrices, review events, performance CSV imports, owner-approved reusable learnings, directional fatigue analysis, governed experiment plans, rights passports and advisory margin-aware provider routing.

The Batch 399 routing contract explicitly stops before quote approval-to-reservation handoff. A review decision of `approved_for_production` is not itself a financially authorized generation instruction. The next commercial milestone must close that gap without creating a second wallet, pricing authority or publication path.

## Required lifecycle

1. **Brief and brand snapshot** — retain the campaign's approved Creative DNA version and digest. Any brand change creates a new reviewable snapshot; it must not silently rewrite an existing campaign.
2. **Variant approval** — record the exact variant digest, reviewer, decision, timestamp and policy version. Rejected or stale variants cannot proceed.
3. **Server quote** — resolve provider/model eligibility, current provider rate card, customer credit policy, currency, fees, support reserve and contribution margin exclusively on the server. Bind the quote to immutable input and pricing fingerprints, project, campaign, variant, customer, expiry and policy version.
4. **Customer authorization** — require an authorized workspace actor to accept the exact customer price and credit amount before reservation. Approval must fail closed if the quote expires or any bound input changes.
5. **Atomic reservation** — use the existing authoritative customer/project wallet and durable reservation ledger. A unique idempotency key must prevent duplicate reservations across retries, concurrent requests and webhook replays. Never create a campaign-local balance.
6. **Execution handoff** — enqueue only the approved, reserved, immutable job payload. Re-check entitlement, project membership, provider readiness, quote expiry and reservation ownership at the server boundary. Workers must use lease fencing and must not accept client-supplied provider costs.
7. **Settlement or release** — settle against verified provider usage and the existing ledger; release unused reservations on terminal failure/cancellation. Late worker completion must not override a terminal cancellation or settle twice.
8. **Asset publication** — publish only validated outputs through the existing private asset/publication ledger. Keep publication separate from generation success; retain asset digest, provenance, rights scope, campaign and variant lineage.
9. **Reconciliation** — expose a read-only lifecycle view that reconciles quote, authorization, reservation, provider job, actual cost, settlement, refund/release and published asset. Any mismatch becomes an operator-visible exception, not an invented balance adjustment.

## State machine

Allowed forward transitions:

- `draft → reviewed`
- `reviewed → quoted`
- `quoted → customer_approved`
- `customer_approved → reserved`
- `reserved → queued`
- `queued → running`
- `running → succeeded | failed | cancelled`
- `succeeded → publication_pending → published`

Terminal states are immutable. A retry is a new attempt under the same logical job/reservation policy, not a second charge. A re-quote is required after expiry or any change to campaign/variant digest, provider/model, pricing record, credit policy, customer, project, currency or requested production parameters. No client may directly set a lifecycle state.

## Invariants

- One logical production request has at most one active reservation.
- One idempotency key cannot be reused with a different canonical request fingerprint.
- Customer-visible price, credits and currency are fixed by the server quote; the browser cannot submit or override them.
- Provider actual cost is recorded from verified provider receipts or a clearly marked unresolved state; never substitute estimates for actuals.
- Credits are not deducted twice on webhook replay, worker retry, cancellation race or network timeout.
- Reservation release and settlement are mutually exclusive terminal accounting outcomes.
- A successful generation does not imply successful publication.
- Tenant/project access is checked on every read and mutation; finance details are not exposed to ordinary project viewers.
- Every state transition has actor/system identity, timestamp, correlation ID, idempotency key, before/after state, policy version and an append-only audit event.
- No production, migration or paid-provider action is enabled by this contract.

## API and persistence work required

Before implementation, map the existing Neon/PostgreSQL reservation, generation approval, enqueue, worker lease, settlement, cancellation, asset publication and audit repositories. Reuse their authoritative RPCs and constraints. Do not add a parallel campaign ledger or generic status JSON that bypasses existing state machines.

The implementation PR must document:
- exact existing tables/RPCs/repositories reused;
- canonical request and quote fingerprint fields;
- idempotency uniqueness scope and replay response semantics;
- transaction boundary for customer approval plus reservation;
- outbox/queue handoff and crash recovery;
- settlement, cancellation and refund/release ownership;
- role matrix for owner, editor, reviewer, finance administrator and viewer;
- migration need, rollback/forward-fix plan and backup/restore evidence, if any.

If the current repositories cannot support an invariant without a schema change, stop at a separate migration proposal and obtain approval before applying it to staging.

## Mandatory test matrix

| Area | Required evidence |
|---|---|
| Quote integrity | Client-supplied cost/price ignored; exact provider/model and rate-card fingerprint; expiry; changed input invalidates quote |
| Authorization | Owner/editor role rules; viewer denial; cross-project and cross-tenant denial |
| Concurrency | Two simultaneous approvals create one reservation and one logical enqueue |
| Idempotency | Repeated request, webhook replay, worker retry and network timeout return the same durable outcome |
| Accounting | Reservation, actual-cost settlement, unused release, refund and reconciliation balance |
| Cancellation | Cancellation wins against late worker completion; no double settle/release |
| Worker fencing | Stale lease cannot submit, renew, settle or publish |
| Provider failure | Unknown/partial receipt remains an exception; no fabricated actual cost |
| Publication | Only validated private output is published; publication retry is idempotent |
| Audit | Append-only transitions with actor, correlation, fingerprints and policy versions |
| Recovery | Process crash at every boundary resumes or reconciles without duplicate charge |
| Regression | Existing billing, subscription entitlements, campaign routing, private assets, workflow execution and financial reports remain green |

## Acceptance gates

1. Exact-head typecheck, build and focused campaign/financial/billing tests pass.
2. Disposable PostgreSQL integration tests prove transactionality, unique constraints, replay, tenant isolation, worker fencing, cancellation and settlement.
3. Staging tests use synthetic customers and explicitly approved low-cost/no-cost provider fixtures; no real provider spending.
4. Reconciliation proves every test reservation ends in exactly one settled, released or explicitly unresolved state.
5. Security review confirms server-side role enforcement and no cross-tenant finance leakage.
6. Product UI displays lifecycle state, customer price, reservation, actual cost, margin, blockers and recovery status with clear distinction between estimates and verified values.
7. Production remains unchanged until a separate release decision and explicit approval.

## Deferred on purpose

- Automatic campaign publication or ad-account spend.
- Automatic budget increases or provider purchases.
- FX conversion without an approved, timestamped rate source.
- Statutory revenue recognition, tax treatment or audited financial statements.
- New paid infrastructure, worker services or provider credentials.
- Any migration or production rollout.

## Competitive product outcome

This lifecycle is the foundation for a customer-trust advantage: agencies can see what they approved, what was reserved, what was actually spent, what was delivered and what margin was earned. Pair it with existing Creative DNA, creative fatigue evidence, experiments, rights passports and margin-aware routing to deliver an accountable campaign-production business rather than a model catalogue.


## Repository integration map — verified during Batch 408 discovery

The following existing boundaries were inspected on the Batch 405 campaign-routing branch and the current `main` tree. This map narrows implementation work and prevents duplicate financial systems.

| Concern | Existing implementation | Current boundary |
|---|---|---|
| Campaign identity, approved variant and review | `server/core-postgres-campaign-intelligence-api.mjs` | Stores campaign, pinned Creative DNA digest, variant digest and review events in the project workspace. |
| Margin-aware recommendation | `server/campaign-routing-candidate-resolver.mjs`, `server/campaign-margin-aware-routing.mjs` | Server resolves model/rate-card/evidence and produces a recommendation; response is advisory and explicitly performs zero provider calls and zero credit reservation/deduction. |
| Workflow quote | `server/neon-workflow-financial-quote-service.mjs` | Produces an immutable, expiring quote from an immutable workflow graph and server-side provider quote adapter, approved-budget resolver and USD-to-credit policy. |
| Video approval and queue | `server/cloud-video-generation-dispatch.mjs`, `server/cloud-video-generation-repositories.mjs` | Existing approved-shot submission, idempotent registration/enqueue, lease-aware task reservation and cancellation state transitions. Dispatch deliberately holds paid work when authoritative customer-credit settlement is not ready. |
| Financial reservation and settlement | `server/neon-postgres-video-financials.mjs` | Existing `reserve`, `settleJob`, `finalize` and lease-fenced `finishVideoJob` operations call the authoritative Neon financial RPCs. |
| Private asset publication | Existing asset-publication PostgreSQL integration and publication repositories | Separate publication ledger, immutable lineage and worker fencing; generation success must not be treated as publication success. |

### Confirmed integration gap

The campaign routing API currently persists a recommendation only. It does not create a workflow run, call the workflow quote service, create a video-generation approval, reserve credits or enqueue a provider task. The cloud-video dispatch path is a separate approval flow. The implementation must bridge these existing services through a server-owned immutable campaign/variant snapshot, preserving project and owner identity, rather than adding another campaign wallet or directly writing campaign status fields to simulate execution.

### Batch 408 implementation order

1. Define a typed server-only adapter from an approved campaign variant and selected recommendation to an immutable workflow/shot request. Reject stale campaign, variant, brand, routing quote, provider rate-card and evidence fingerprints.
2. Resolve a fresh customer-facing quote using the existing quote service and current pricing/credit policies. Keep estimated provider cost, customer price, reserved credits and currency distinct.
3. Bind customer acceptance to the exact quote hash, campaign/variant digest, project, actor, expiry and policy version.
4. Reuse the existing approval, reservation and enqueue path. A replay must return the same durable approval/job result; it must not create a second reservation.
5. Reconcile verified provider receipts through the existing financial finalization path. Unknown or partial receipts remain unresolved exceptions; never manufacture actual cost.
6. Publish validated output through the existing private publication ledger, retaining campaign, variant, Creative DNA, rights passport and asset digest lineage.
7. Add disposable PostgreSQL end-to-end tests for quote tampering, stale approval, concurrency, idempotency, tenant isolation, cancellation races, stale worker leases, settlement/release, publication retries and full reconciliation.

No schema change is presumed. If the existing transaction boundaries cannot atomically bind quote acceptance, approval, reservation and queue handoff, prepare a separate migration proposal with rollback and restore evidence; do not apply it without explicit staging approval.

### Batch 408 stop conditions

- Parent Batch 406 CI must complete successfully on its exact head before this stacked lifecycle work is accepted.
- Batch 399/405 campaign routing remains advisory until the complete quote-to-publication journey passes isolated PostgreSQL and staging acceptance.
- No live provider call, real customer credit movement, payment, automatic publication, production migration, deployment or paid infrastructure is authorized by this work.
