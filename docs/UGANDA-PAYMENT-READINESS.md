# Uganda payment readiness for Executive Visuals

**Prepared:** 13 December 2026  
**Status:** Research and integration decision record only. No merchant account, payment configuration, credentials, subscriptions or live collections are activated by this document.

## Executive recommendation

Design the launch payment layer around two distinct payment needs:

1. **Local acquisition and one-off top-ups:** support mobile money and local cards through a Uganda-capable gateway. Keep checkout currency and settlement currency explicit.
2. **Recurring SaaS subscriptions:** use a provider and merchant account whose recurring-payment capability is confirmed for the actual merchant account, with verified cancellation, renewal, failed-payment and refund webhooks.

Pesapal is a strong local-first candidate because its Uganda business pages document UGX and USD acceptance, cards and mobile money, and its API3 recurring-payments help page documents automated recurring card payments for Visa and Mastercard. Flutterwave is a viable second candidate with published Uganda fees and local mobile-money/card support. Neither should be treated as production-ready until the specific merchant account is approved and sandbox-to-settlement reconciliation passes.

## Provider facts verified from public documentation

### Pesapal Uganda

- Uganda business pages list acceptance in UGX and USD, Visa, Mastercard, AMEX and mobile money.
- The online-payment page describes website API integration, payment links and transaction reporting.
- The payments-page product supports cards, mobile money and bank transfer, with settlement to a local bank account described as two business days.
- Pesapal's API3 recurring-payments documentation says recurring schedules can be created for customers who opt in; Visa and Mastercard are currently listed as supported recurring cards.
- Pesapal's merchant-registration guidance says a business account, website integration and signed organizational contract are required.

Official references:
- https://www.pesapal.com/ug/business
- https://www.pesapal.com/ug/business/online
- https://www.pesapal.com/ug/business/online/payments-page
- https://pesapalv2.zohodesk.com/portal/en/kb/articles/recurring-payments
- https://pesapalv2.zohodesk.com/portal/en/kb/articles/merchant-registration-procedure

Do not assume the recurring feature is automatically enabled on a new merchant account. Obtain written confirmation from Pesapal and validate the exact API version, account-number/recurring opt-in, cancellation, notifications and settlement reports.

### Flutterwave Uganda

Its current Uganda pricing page publishes:
- Local card collections: 4.8%.
- International card collections: 4.8%.
- Wallet/mobile-money collections: 3%.
- Bank payouts: UGX 5,000.
- Mobile-money payouts: UGX 1,000 below UGX 125,000; 1.2% at or above UGX 125,000.
- Pricing excludes VAT and other applicable taxes.

Its Uganda onboarding help page lists individual, sole-proprietor and company KYC requirements, including identity, bank reference details, verifiable website, business profile and physical address; additional documents apply to registered entities. It states local settlement is processed within 24 hours and foreign settlement within five days, subject to the account and transaction.

Official references:
- https://www.flutterwave.com/ug/pricing
- https://flutterwave.com/ug/support/general/heres-all-you-need-to-know-about-operating-a-flutterwave-account-in-uganda
- https://flutterwave.com/ug/support/payment-methods/pay-with-card

These published rates are reference inputs, not a signed merchant quote. Confirm the merchant dashboard's actual rates, settlement currency, limits, tax treatment, refund fees, chargeback fees and payout charges before activating checkout.

## Product/payment architecture

Do not couple the credit wallet to one payment processor. Keep a normalized payment-provider adapter and the existing server-owned financial ledger as the source of truth.

Required lifecycle:
1. Create an order for a subscription invoice or one-time credit pack.
2. Persist the intended amount, currency, account, plan/pack, pricing version and idempotency key before redirecting to hosted checkout.
3. Verify the provider transaction server-to-server; never grant credits from a browser redirect alone.
4. Verify webhook signature/authenticity, amount, currency, merchant reference and final transaction status.
5. Persist the provider event ID and enforce idempotent processing.
6. Grant the subscription entitlement or credit pack exactly once in the financial ledger.
7. Reconcile refunds, reversals, chargebacks, failed renewals and cancellations.
8. Match the internal ledger against provider settlement and bank/mobile-money payout statements.

Never store card PAN/CVV. Use provider-hosted checkout/tokenization. Keep raw provider credentials server-side and out of logs.

## Subscription packaging implications

- Offer mobile money and card checkout for one-time credit packs where supported.
- Offer recurring card subscriptions only after merchant-account approval and a complete renewal/cancellation test.
- If a customer pays by mobile money but recurring debits are unavailable for that method, present a clearly labelled manual renewal flow; do not imply automatic renewal.
- Keep subscription entitlements separate from purchased credits and promotional credits.
- Display price, currency, billing interval, renewal behavior, cancellation route, included credits and credit expiry before confirmation.
- Do not grant monthly subscription credits on an unverified payment event or duplicate webhook.
- Support transparent cancellation and a visible renewal/payment history.

## Fee-aware pricing

For each payment method, calculate the processor fee using the merchant's confirmed rate card and include fixed payout/settlement costs where relevant. At a published percentage fee (f), a gross-up estimate for a target net receipt (N) is:

[
	ext{customer charge} = \frac{N + \text{fixed fees}}{1-f}
]

Do not use this simplified formula as the final price if taxes, FX conversion, refunds or other processor fees apply. The actual ledger must record the provider's fee and settlement amount from authoritative transaction/settlement evidence.

## Acceptance checklist before launch

- [ ] Merchant account approved for the correct legal entity and website.
- [ ] Written confirmation of enabled methods, currencies, recurring payments and settlement account.
- [ ] Confirmed fee schedule, taxes, payout timing, limits and refund/chargeback rules.
- [ ] Sandbox checkout and signed webhook verification.
- [ ] Duplicate webhook, delayed webhook, out-of-order event and browser-abandonment tests.
- [ ] Subscription purchase, renewal, failed renewal, cancellation and refund tests.
- [ ] Mobile-money one-time top-up and provider settlement reconciliation.
- [ ] Exactly-once credit grants and ledger reconciliation.
- [ ] Customer-facing payment terms, renewal disclosure, cancellation and refund policy.
- [ ] Owner dashboard can pause a payment method and inspect reconciliation exceptions.

## Decision

Use Pesapal as the first local-integration candidate for Uganda, subject to merchant approval and recurring-card confirmation. Keep Flutterwave as a documented alternative or fallback after its actual merchant account and fee schedule are validated. Choose the final provider per payment method based on real merchant acceptance, settlement reliability, customer conversion and total fees—not on the existence of an API adapter.

This document does not authorize payment activation, production deployment, paid infrastructure, provider spending, or database migrations.
