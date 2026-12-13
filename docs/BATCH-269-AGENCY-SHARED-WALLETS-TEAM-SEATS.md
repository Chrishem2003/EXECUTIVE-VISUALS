# Batch 269 — agency shared wallets, member controls and team seats

## Commercial outcome

Agency and Studio subscriptions need more than additional seats. The owner must be able to fund a shared project budget, attribute usage to individual members, cap member spend and prevent invitations beyond the account's purchased seat allowance.

## Wallet architecture

A verified prepaid credit-pack purchase now feeds three coordinated ledgers:

1. Supabase customer billing ledger: payment, invoice, receipt and customer-facing purchase history remain authoritative.
2. Supabase cloud-generation ledger: the same purchase is granted idempotently so cloud generation and project shared wallets can spend it.
3. Isolated Neon execution ledger: Batch 268's transactional outbox mirrors the grant using a payment-scoped idempotency key.

The Batch 269 trigger writes the Supabase generation-wallet grant and Neon outbox record in the same transaction as the verified credit-ledger purchase grant. Existing successful purchases are backfilled. A replay cannot create a second grant.

## Project shared wallets

- Project owners can configure a project monthly spend ceiling.
- Owners can transfer credits from their personal generation wallet into a project shared pool.
- Transfers use idempotency keys and append-only ledger entries.
- Project generation reservations debit the shared pool when configured and otherwise retain the existing personal-wallet path.
- Actual provider cost settlement is fenced by the original reservation; actual cost cannot exceed reserved credits.
- Owners can inspect member-attributed usage.

## Member spend controls

- Project owners can add and remove members.
- Members can have an individual monthly credit ceiling.
- Policies can be paused or reactivated.
- Reservations are attributed to the authenticated member and checked against both project and member limits.
- A project owner is the only actor allowed to configure the pool, fund it or manage member policies.

## Account-wide team seats

- Team capacity comes from the active subscription's immutable entitlement snapshot.
- A member invitation is rejected when the account has no verified seat entitlement, when the subscription is ambiguous, or when the account has exhausted its seat allowance.
- The project member directory remains readable when adding members is blocked.
- Draft plan hypotheses do not publish seat allowances or activate checkout.

## Provider versus customer credits

Provider-specific credits and customer-billed credits are separate units. A quote stores both:
- provider credits for provider-side usage accounting;
- customer credits calculated server-side from normalized provider cost, payment fees, support reserve and target margin.

Approval reserves the customer-credit amount, not the provider-credit estimate. Legacy quotes without a customer-credit price fail closed.

## Rollout boundary

- Project credit pool API is disabled by default with PROJECT_CREDIT_POOL_API_ENABLED=false.
- It requires the cloud timeline API, Supabase authentication and the matching database migrations.
- Team-seat limits remain fail-closed until a finance-approved active plan snapshot contains limits.teamSeats.
- No plan is automatically published and no new paid provider request is issued by these workflows.
- CI applies migrations only to disposable PostgreSQL.
- No production deployment, production migration, or paid infrastructure change is part of this batch.
