# Batch 167 — Complimentary access administration

This batch adds an owner-only workflow for granting the existing no-cost Free subscription plan to a customer account.

## Free plan policy in staging

The active `free` plan currently has:

- USD 0 subscription price
- 0 included AI credits
- AI generation disabled
- 3 projects and 1 team seat
- Timeline editor enabled
- 512 MB asset-storage allowance

This is deliberately a product-access tier, not a free AI-generation allowance. It does not authorize paid model execution or silently create provider spend.

## Owner workflow

The administrator workspace offers a **Grant Free plan access** panel.

- Customer choices are restricted to active, email-verified Supabase customer accounts.
- Owner and every platform-admin account are excluded in both the UI and server-side grant validation.
- Duration defaults to 30 days and is limited to 1–366 days.
- A meaningful audit reason of at least 8 characters is required and secret-like content is sanitized before persistence.
- The UI only submits the `free` plan code; it does not offer paid tiers in this workflow.
- The server requires a recent owner AAL2 session and delegates to the database's `grant_customer_subscription` RPC.
- The database rejects duplicate active subscriptions and writes a durable `subscription_events` record.

The owner audit feed now includes subscription events and shows the target customer where the account directory can resolve it.

## Activation requirements

The form remains disabled until:

1. Supabase server-side administration credentials are configured and the account directory is ready.
2. The staging financial/billing API is enabled.
3. The owner has a recent AAL2 session.

No Paddle or Pesapal provider credentials are needed to grant the no-cost Free plan. Their payment/checkout flows remain separately gated and are not enabled by this batch.

## Safety

- No customer subscription was granted while implementing this batch.
- No credit grant is performed.
- No AI provider is invoked.
- No payment is captured.
- No production database or billing configuration is changed.
