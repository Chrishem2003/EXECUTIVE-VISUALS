# Batch 260 — Pesapal prepaid credit-pack checkout

## Purpose

Expose a server-priced, one-time credit-pack purchase path through the existing Pesapal adapter and existing customer credit ledger. This is a current-main integration, not a merge of the stale Batch 65–69 branch stack.

## Customer flow

1. The authenticated Billing workspace requests active products from `GET /api/billing/products`.
2. Product name, UGX amount and credit units come from the server-owned `executive_visuals.billing_products` catalogue. The browser submits only the product code and contact details.
3. `POST /api/billing/credits/topup-checkout` reserves the purchase through `reserve_credit_pack_purchase`, using a per-request idempotency key.
4. The server creates a Pesapal hosted checkout against the reserved amount and stores the tracking ID and HTTPS checkout URL on the pending payment.
5. A Pesapal IPN is only a notification. The server calls the existing Pesapal transaction-status adapter and checks merchant reference, tracking ID, exact amount and currency.
6. Only a verified matching transaction reaches `finalize_credit_pack_purchase`.
7. The database finalizer changes payment status, inserts one idempotent purchase-grant ledger entry, creates one invoice and one receipt outbox event. The browser never grants or increments credits.

## Safety and accounting

- Product prices and credit quantities are database-owned; the API ignores browser-supplied amounts and units.
- Checkout is Pesapal-only and UGX-only in this implementation.
- Repeated idempotency keys reuse the same payment record.
- Completed purchases return an idempotent success response without starting another checkout.
- If an idempotent replay finds a pending reservation without a persisted hosted-checkout ID/URL, it returns `CREDIT_PACK_CHECKOUT_IN_PROGRESS` and does not create another Pesapal order. This closes the concurrent/retried request window where the original provider checkout may still be in flight; an uncertain first attempt must be reconciled before another provider order is submitted.
- IPN mismatches are rejected before the finalization RPC.
- Credit grants, invoices and receipt notifications are protected by database uniqueness/idempotency.
- New catalogue products are created inactive; only an allowlisted platform administrator can list drafts, create packs, update them, or explicitly publish/disable them. Publishing requires a separate `confirmPublish: true` action.
- Catalogue mutations are audited with product code, currency, amount and credit units. No default price or credit quantity is invented.
- The migration is tested only in the disposable PostgreSQL CI database. It has not been applied to hosted staging or production.
- No live provider checkout, customer charge, credit grant, production deployment or paid infrastructure is performed by this PR.

## Operational prerequisites before staging checkout

- Finance/product owner must approve each pack's UGX price and credit quantity using actual provider invoices, retry costs, infrastructure allocation, payment fees and target margin.
- A platform operator must publish the approved pack in the server-owned product catalogue.
- Pesapal sandbox credentials, registered IPN and callback URLs must be verified in the isolated staging environment.
- Run the isolated PostgreSQL migration/integration test and end-to-end sandbox checkout/IPN replay test.
- Confirm invoice, credit ledger, wallet display and notification outbox records after verification.
- Keep live checkout disabled until finance, legal/tax and payment-provider acceptance is complete.

## Validation

The billing self-service workflow applies the additive migration to its disposable PostgreSQL database and executes the top-up integration script. Node tests cover active customer product listing, administrator authorization, inactive catalogue creation, explicit publication confirmation, price/credit bounds, server-priced checkout, idempotent replay, verified IPN fulfillment and mismatched tracking rejection.

## Explicit non-goals

This batch does not seed or automatically publish products, enable Flutterwave, create subscription entitlements, change recurring subscription plans, issue automatic refunds, or apply any hosted database migration.
# Batch 260 — Pesapal prepaid credit-pack checkout

## Purpose

Expose a server-priced, one-time credit-pack purchase path through the existing Pesapal adapter and existing customer credit ledger. This is a current-main integration, not a merge of the stale Batch 65–69 branch stack.

## Customer flow

1. The authenticated Billing workspace requests active products from `GET /api/billing/products`.
2. Product name, UGX amount and credit units come from the server-owned `executive_visuals.billing_products` catalogue. The browser submits only the product code and contact details.
3. `POST /api/billing/credits/topup-checkout` reserves the purchase through `reserve_credit_pack_purchase`, using a per-request idempotency key.
4. The server creates a Pesapal hosted checkout against the reserved amount and stores the tracking ID and HTTPS checkout URL on the pending payment.
5. A Pesapal IPN is only a notification. The server calls the existing Pesapal transaction-status adapter and checks merchant reference, tracking ID, exact amount and currency.
6. Only a verified matching transaction reaches `finalize_credit_pack_purchase`.
7. The database finalizer changes payment status, inserts one idempotent purchase-grant ledger entry, creates one invoice and one receipt outbox event. The browser never grants or increments credits.

## Safety and accounting

- Product prices and credit quantities are database-owned; the API ignores browser-supplied amounts and units.
- Checkout is Pesapal-only and UGX-only in this implementation.
- Repeated idempotency keys reuse the same payment record.
- Completed purchases return an idempotent success response without starting another checkout.
- If an idempotent replay finds a pending reservation without a persisted hosted-checkout ID/URL, it returns `CREDIT_PACK_CHECKOUT_IN_PROGRESS` and does not create another Pesapal order. This closes the concurrent/retried request window where the original provider checkout may still be in flight; an uncertain first attempt must be reconciled before another provider order is submitted.
- IPN mismatches are rejected before the finalization RPC.
- Credit grants, invoices and receipt notifications are protected by database uniqueness/idempotency.
- New catalogue products are created inactive; only an allowlisted platform administrator can list drafts, create packs, update them, or explicitly publish/disable them. Publishing requires a separate `confirmPublish: true` action.
- Catalogue mutations are audited with product code, currency, amount and credit units. No default price or credit quantity is invented.
- The migration is tested only in the disposable PostgreSQL CI database. It has not been applied to hosted staging or production.
- No live provider checkout, customer charge, credit grant, production deployment or paid infrastructure is performed by this PR.

## Operational prerequisites before staging checkout

- Finance/product owner must approve each pack's UGX price and credit quantity using actual provider invoices, retry costs, infrastructure allocation, payment fees and target margin.
- A platform operator must publish the approved pack in the server-owned product catalogue.
- Pesapal sandbox credentials, registered IPN and callback URLs must be verified in the isolated staging environment.
- Run the isolated PostgreSQL migration/integration test and end-to-end sandbox checkout/IPN replay test.
- Confirm invoice, credit ledger, wallet display and notification outbox records after verification.
- Keep live checkout disabled until finance, legal/tax and payment-provider acceptance is complete.

## Validation

The billing self-service workflow applies the additive migration to its disposable PostgreSQL database and executes the top-up integration script. Node tests cover active customer product listing, administrator authorization, inactive catalogue creation, explicit publication confirmation, price/credit bounds, server-priced checkout, idempotent replay, verified IPN fulfillment and mismatched tracking rejection.

## Explicit non-goals

This batch does not seed or automatically publish products, enable Flutterwave, create subscription entitlements, change recurring subscription plans, issue automatic refunds, or apply any hosted database migration.
