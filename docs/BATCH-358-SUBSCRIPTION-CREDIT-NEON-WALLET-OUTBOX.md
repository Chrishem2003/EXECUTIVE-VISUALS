# Batch 358 — verified subscription credits reach the Neon execution wallet

Date: 17 December 2026  
Scope: Supabase authoritative ledger, existing transactional grant outbox, isolated Neon execution wallet.

## Finding

The verified subscription purchase and Paddle renewal functions already write included subscription credits to the authoritative Supabase `credit_ledger`. The existing Neon wallet outbox only mirrored `credit_pack_purchase` payments. As a result, verified subscription-period credits could be visible in the customer ledger but absent from the Neon execution wallet used for generation reservations.

## Implementation

- Reuse the existing `generation_credit_grant_outbox`; no parallel wallet or credit ledger is introduced.
- Extend its verified-grant trigger to accept successful `subscription_purchase` and `subscription_renewal` ledger entries from Flutterwave, Paddle and Pesapal, while preserving existing credit-pack handling.
- Require the payment and ledger rows to agree on owner, subscription ID and plan code; require the subscription record to exist and the billing period to be valid and positive.
- Use a distinct `subscription-neon-wallet:<payment-id>` idempotency namespace. Each verified payment can create at most one outbox row.
- Backfill eligible historical subscription grants and fail the migration if a successful subscription grant has malformed or unresolvable evidence.
- Extend the existing relay worker to recognize subscription grants and label Neon evidence as `verified_subscription_payment`.
- Add unit tests for the subscription relay path and migration contract.
- Extend the disposable PostgreSQL integration to verify both initial subscription purchase and recurring renewal grants are enqueued, claimable and acknowledged.

## Verification

```sh
node --test server/tests/generation-credit-grant-outbox.test.mjs
npm run verify:generation-credit-grant-outbox
```

The billing self-service CI workflow applies the migration after the existing subscription-provider and credit-pack outbox migrations, then runs the SQL integration script against its disposable billing database.

## Safety

Supabase remains the authoritative customer credit ledger. The outbox is a transactional mirror only. This change does not create credits from browser input, activate checkout, alter plan prices, issue provider calls, or change production balances. The migration is source-controlled for CI/staging verification; it is not applied to production or the connected staging database by this PR.
