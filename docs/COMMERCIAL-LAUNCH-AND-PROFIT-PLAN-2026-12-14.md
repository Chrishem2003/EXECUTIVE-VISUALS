# Executive Visuals — Commercial Launch and Profit Plan

**Prepared:** 14 December 2026  
**Status:** Operating plan for staging validation; not authorization to activate live billing, spend on providers, or deploy production.

## 1. Positioning

Position Executive Visuals as an **AI creative production workspace for creators and agencies**, not as another generic prompt-to-video generator.

The differentiated customer outcome is a managed production workflow:

1. Turn a brief into a creative direction and storyboard.
2. Select a provider/model based on quality, price, duration and rights constraints.
3. Estimate cost and customer credits before approval.
4. Generate and edit assets in a project workspace.
5. Review, revise, localize and export campaign-ready deliverables.
6. Retain project history, approvals, usage and invoices.

Sell the finished workflow and team collaboration—not access to a long list of model names.

## 2. Initial customer segments

Prioritize segments with recurring production needs and a clear willingness to pay:

- **Small creative agencies:** monthly campaign variations, client review, reusable brand kits and shared credit budgets.
- **Social media managers:** recurring short-form packages, captions, localization and multiple aspect ratios.
- **E-commerce brands:** product launch creatives, ad variations and seasonal campaign assets.
- **Independent creators:** affordable access to a reliable editing and generation workflow.

The first pilot should be service-assisted: onboard five agencies, learn their real production mix, and turn two successful projects into permissioned case studies.

## 3. Pricing hypotheses

These are proposed test prices, not published commitments. Validate willingness to pay and measured provider costs before activating them.

| Plan | Proposed price | Intended buyer |
|---|---:|---|
| Creator | $9/month | Individual testing and light usage |
| Professional | $29/month | Regular independent creators |
| Studio | $79/month | Small production teams |
| Agency | $199/month | Client-facing teams and shared workspaces |
| Enterprise | Custom | Larger teams, controls and negotiated service |

Avoid unlimited generation. Include a measured monthly allowance, enforce fair-use limits, and sell additional credit packs with transparent cost-based floors. Do not advertise a credit allowance until finance evidence supports it.

## 4. Unit economics and guardrails

For every plan and generation operation, calculate contribution using actual reconciled costs:

Contribution = collected revenue - payment fees - provider costs - infrastructure/storage - retries - refunds/chargebacks - support allocation - other variable costs.

Track both **gross margin** and **contribution margin**. Do not treat gross checkout revenue, unused prepaid credits, or ad-platform ROAS as profit.

The subscription allowance ceiling should use:

Maximum credits = floor((monthly price - payment fees - fixed service cost - target contribution) / measured variable cost per credit).

The ceiling is not the allowance to publish. Hold back headroom for provider price changes, retries, support and unusual workloads.

Controls required before paid launch:

- Reserve customer credits before a provider request; settle against actual usage.
- Release reservations safely for cancelled or failed jobs.
- Prevent duplicate webhook grants and replayed reservations.
- Keep provider cost separate from customer credit value.
- Attribute spend to the owner, workspace, member, provider and model.
- Block unpriced models and unverified cost assumptions.
- Show estimated cost and credit use before approval.
- Keep a per-customer margin and refund/dispute view.

## 5. Payment rails and country readiness

Use separate rails for international SaaS subscriptions and local East African checkout.

- **Paddle:** evaluate as the international merchant-of-record option, subject to supplier approval, product eligibility and payout verification. Its published pay-as-you-go checkout price is 5% + $0.50, with custom pricing for some low-value/high-volume cases. Uganda is not listed among the unsupported supplier countries in its current help article, but that is not a guarantee of account acceptance or payout approval. Verify with Paddle before enabling live checkout.
- **Pesapal Uganda:** evaluate for local/regional customers who prefer UGX/USD, cards and mobile money. Confirm the merchant agreement, business documents, settlement bank and actual quoted fees before launch. Its Uganda FAQ describes business-account onboarding and settlement to a bank account in the country of registration.
- **Flutterwave Uganda:** keep paused until KYC and settlement details are approved. Published Uganda pricing currently lists 3% for wallet/mobile-money collections and 4.8% for international cards; fees, taxes and settlement charges must be included in price-floor calculations.

Never make the UI show a payment provider as live until credentials, webhooks, refunds, settlement reconciliation and owner approval have all passed staging acceptance.

## 6. 90-day go-to-market

### Days 1–30: validate the offer

- Recruit five agency design partners and ten independent creators.
- Offer guided onboarding and a defined pilot scope, not unlimited free credits.
- Publish three short demonstrations: brief-to-storyboard, campaign variations, and team review/export.
- Collect baseline data on generation mix, provider cost, time saved and export success.
- Ask for permission before publishing customer work or logos.

### Days 31–60: convert and retain

- Convert successful pilots to Creator, Professional, Studio or Agency plans.
- Add an agency onboarding checklist, project templates and reusable brand kits.
- Publish two customer case studies with measured turnaround and workflow outcomes.
- Introduce referral credits only after first verified paid subscription and anti-abuse checks.
- Review churn reasons and unused-credit behavior weekly.

### Days 61–90: scale only what works

- Focus marketing on the best-converting segment and the workflows with positive contribution margin.
- Test search content, creator partnerships, agency referrals and targeted demos before increasing paid-ad spend.
- Increase acquisition spend only when customer acquisition cost, gross margin and payback period are measured.
- Add annual plans only after monthly retention and refund behavior are understood.

## 7. Operating dashboard

Review weekly:

- Visitor-to-signup and signup-to-first-export conversion.
- Time to first successful export.
- Free-to-paid conversion and paid activation.
- Monthly recurring revenue, average revenue per account and expansion revenue.
- Monthly logo churn and revenue churn.
- Customer acquisition cost and payback period by channel.
- Provider cost per successful output and per customer credit.
- Gross margin and contribution margin by plan, model and customer.
- Retry/failure rate, refunds, chargebacks and credit adjustments.
- Support time per paid customer and storage cost per active workspace.

Pause campaigns or disable a model when its measured contribution becomes negative or its cost evidence is stale.

## 8. Launch gates

A marketing launch is not the same as a production billing launch. Before accepting real customer money, verify all of the following:

1. Production database is durable PostgreSQL with tested backups and restore.
2. Private asset upload, readback, tenant isolation and export are verified.
3. Worker recovery, retries, leases and cancellation settlement pass.
4. Subscription activation, renewal, cancellation, grace period and entitlement removal pass.
5. Webhook signatures, idempotency, duplicate delivery and replay protection pass.
6. Credit reservation, settlement, refunds and payout reconciliation pass.
7. Owner MFA, AAL2, audit trail and admin authorization pass.
8. Customer-facing terms, privacy, refund policy, support route and provider disclosures are published.
9. Finance has verified real provider costs and approved each plan allowance.
10. Production release has explicit owner approval and a rollback plan.

Until then, keep staging isolated, keep live provider spending disabled, and use non-production test transactions only.

## 9. Decision rule

Do not optimize for signups alone. Optimize for **retained paying customers whose recurring revenue exceeds their provider, payment, infrastructure and support costs**.

A smaller set of profitable agency customers is a better launch signal than a large free user base that consumes expensive video generations.


## 10. Market and payment reference refresh — 15 December 2026

This refresh adds current public reference evidence; it does not change published Executive Visuals prices, enable a payment provider or authorize live billing.

### Competitor packaging

- Higgsfield's current plan guidance describes individual and business tiers built around monthly credits, model access, parallel generation, credit packs and team-shared balances. Its business guidance also highlights admin spend controls and pooled workspace credits. This supports the proposed packaging direction: a clear subscription for collaboration and workspace value, bounded included usage, and separately metered top-ups.
- Runway's official pricing page currently presents annual-billing equivalents of US$12/month for Standard, US$28/month for Pro and US$76/month for Max, with higher monthly list prices when billed month-to-month. Its plans specify monthly credit allowances and top-up behavior. Do not copy a competitor's credit count: provider cost and generation mix differ, so Executive Visuals allowances must remain cost-derived.

### Uganda payment readiness

- Paddle's official supported-country guidance says it serves software businesses globally except its published unsupported-country list. Uganda is not on that list. This is a preliminary eligibility signal only: Paddle must still approve the supplier, product and payout details. Its payout help page describes monthly payouts, a minimum US$100 threshold and bank transfer or Payoneer options; confirm the user's actual payout route and bank charges before launch.
- Pesapal Uganda's official online-payments page lists Visa, Mastercard, AMEX and mobile money, with UGX and USD collection. Its recurring-payment documentation describes scheduled Visa/Mastercard payments and requires the merchant to fetch transaction status after a recurring IPN. Therefore, treat an IPN as a prompt to verify the transaction, not as proof of paid status.
- Flutterwave's current Uganda pricing page lists 3% for local wallets/mobile money and 4.8% for international card transactions, excluding VAT and other applicable taxes. Its Uganda help guidance describes local and international card/mobile-money collection and KYC requirements. Keep it disabled until merchant verification, settlement destination and owner approval are complete.

### Commercial decisions

1. Keep the public plan prices as hypotheses until five to ten design partners have completed repeat projects and real provider usage has been reconciled.
2. Separate workspace subscription value from variable AI generation spend; do not sell unlimited premium video.
3. For Uganda, prioritize a verified local mobile-money/card route for one-time checkout and credit packs. Use recurring card billing only where the merchant account and customer consent support it. For mobile-money customers without a recurring mandate, use renewal reminders and customer-initiated payment links.
4. For international subscriptions, evaluate Paddle as merchant of record after supplier and payout approval. Do not enable it merely because the country appears eligible.
5. Include gateway fees, VAT/tax handling, FX, payout fees, refund exposure and chargebacks in every plan's contribution-margin floor.

### Public references checked 15 December 2026

- [Higgsfield — How do plans work?](https://higgsfield.ai/creator-hub/help-center/plans/how-do-higgsfield-plans-work)
- [Runway — Official pricing](https://runway.com/pricing)
- [Paddle — Supported supplier countries](https://www.paddle.com/help/start/intro-to-paddle/which-countries-are-supported-by-paddle)
- [Paddle — Payout timing and methods](https://www.paddle.com/help/manage/get-paid/when-and-how-do-i-get-paid)
- [Pesapal Uganda — Online payments](https://www.pesapal.com/ug/business/online)
- [Pesapal — Recurring payments integration](https://developer.pesapal.com/how-to-integrate/e-commerce/api-30-json/recurringpayments)
- [Flutterwave Uganda — Pricing](https://www.flutterwave.com/ug/pricing)
- [Flutterwave — Uganda merchant onboarding](https://www.flutterwave.com/ng/support/general/heres-all-you-need-to-know-about-operating-a-flutterwave-account-in-uganda)
