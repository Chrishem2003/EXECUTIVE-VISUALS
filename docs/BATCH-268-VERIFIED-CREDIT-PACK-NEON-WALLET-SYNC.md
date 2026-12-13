# Batch 268 — verified credit-pack grants reach the Neon execution wallet

## Problem

A successful Pesapal credit-pack purchase previously granted credits to the Supabase billing ledger, while the isolated Neon video-generation runtime reserved and settled credits in its own execution ledger. These are separate databases. Without a durable bridge, a customer could see a paid balance in Billing while Neon still reports insufficient execution credits.

## Design

Supabase remains authoritative for payment verification, the customer-facing credit grant, invoice and receipt. An AFTER INSERT trigger on the existing executive_visuals.credit_ledger creates a transactional outbox record only when the inserted purchase_grant is linked to a successful credit_pack_purchase payment.

The staging API relay:
1. Claims outbox rows with a database-issued lease and FOR UPDATE SKIP LOCKED.
2. Calls Neon grant_generation_credits_v1 through the existing financial adapter.
3. Uses credit-pack-neon-wallet:<payment-id> as the stable idempotency key.
4. Acknowledges delivery only after receiving a valid Neon ledger receipt.
5. Retries transient failures with bounded backoff and moves repeatedly failing rows to dead_letter.

If Neon is temporarily unavailable, the verified payment remains successful and the durable outbox remains retryable. The webhook still acknowledges the provider notification; it does not claim that the Neon mirror has completed. The API response includes generationWalletSync.status so operators can distinguish synced from pending.

## Boundaries

- The relay is composed only when the explicitly enabled isolated Neon staging application runtime is ready.
- It uses the existing Supabase server credential resolver and never exposes credentials to the browser or logs.
- No provider call is made by the relay.
- Neon grants are idempotent; if the Neon grant succeeds but Supabase acknowledgement is lost, the next attempt safely replays the same grant.
- The Supabase credit ledger remains the source of truth for purchase, invoice and receipt.
- The Neon ledger remains the execution reservation/settlement mirror.
- No hosted migration is applied by CI. The migration and PostgreSQL integration script run only in the disposable billing database.
- No product is seeded or published, no live payment is initiated, and no production configuration or resource is changed.

## Acceptance

- Verified purchase inserts exactly one outbox record in the same Supabase transaction as the customer credit grant.
- Concurrent workers cannot claim the same active lease.
- Neon grants use the same payment-scoped idempotency key across retries.
- A lost/failed acknowledgement does not duplicate credits.
- Retry leases are renewed and delivery becomes terminal only after a confirmed Neon receipt.
- Existing subscription and credit-pack webhook flows remain unchanged except for the post-settlement mirror attempt.
