# Executive Visuals — Commercial Launch and Uganda Payment Strategy
Date: 2026-12-16
Status: launch planning; proposed pricing, not a published offer

## Positioning
Sell a production workspace, not a cheap model wrapper: brief and campaign planning, multi-provider generation, storyboard, timeline editing, audio, approvals, collaboration, private asset library, rendering and export. Lead with measurable customer outcomes: faster ad production, consistent brand output, reusable campaigns and fewer handoffs.

Primary early customer segments:
1. Small marketing agencies and social-media studios producing recurring client content.
2. E-commerce and local brands producing product ads and campaign variations.
3. Freelance video creators who need several models and a single editing/review workspace.
4. Larger teams after the self-serve workflow and support operations are proven.

Start with a narrow, repeatable use case (short-form product/social ads) and recruit 5–10 design partners. Do not market every unfinished capability as available.

## Competitor price anchors (USD, observed 2026-12-16)
- Runway Standard: $15 monthly, or $12/month when billed annually; 625 credits/month.
- Runway Pro: $35 monthly, or $28/month billed annually; 2,250 credits/month.
- Runway Max: $95 monthly, or $76/month billed annually; 9,500 credits/month.
- Higgsfield Starter: $19/month; Plus: $59/month; Ultra: from $129/month. Credit allowances and included models differ by plan and market.

These are competitor reference points, not a direct unit-for-unit comparison. Source pages:
- https://runway.com/pricing
- https://higgsfield.ai/blog/higgsfield-pricing-explained
Re-check both before publishing comparisons; model access, credits, annual billing, regional prices and promotions change.

## Proposed Executive Visuals plans
These are hypotheses to test with customers, not final entitlements:
- Starter — $9/month: limited workspace and small monthly credit allowance; onboarding and previews.
- Creator — $29/month: solo commercial creator, more projects, core model access and paid top-ups.
- Studio — $79/month: collaboration, brand kits, higher concurrency and shared project controls.
- Agency — $199/month: multiple client workspaces, seats, pooled credits, approvals and reporting.
- Enterprise — custom: negotiated seats, controls, support, API and procurement terms.

Do not publish credit quantities until each allowance has been back-tested against the most expensive allowed workload, provider price changes, retry rates and storage/egress. A low entry subscription must not subsidize unlimited premium video.

## Credit economics and price floor
Maintain a platform credit unit independent of any provider's credit system. For every model/operation/resolution/duration, persist:
- provider list/contract cost, pricing source and effective date;
- estimated provider cost and FX conversion used;
- platform credits reserved, provider-reported actual usage and final settled credits;
- payment fee, storage/egress, retry/refund/chargeback allocation;
- gross profit and contribution margin by generation, customer and plan.

Suggested launch target: at least 60% contribution margin on variable production cost after provider charges, payment fees, storage/egress and expected retries/refunds. Treat this as a target to validate, not a guaranteed outcome.

Price floor formula:
`required net revenue = fully loaded variable cost / (1 - target contribution margin)`
At a 60% target, a $1 fully loaded variable generation cost needs at least $2.50 net revenue before fixed overhead and tax. Add payment fees and tax treatment before setting customer-facing prices.

Use a preflight estimate and explicit approval before expensive tasks. Reserve credits atomically before provider submission; reconcile actual usage; release unused reservations only where provider billing semantics allow. Idempotent webhook processing must prevent duplicate subscription grants, top-ups and refunds. No unlimited generation until there is reliable per-model cost data and a strict fair-use ceiling.

## Payment strategy for a Uganda-based supplier
### Global subscriptions
Paddle's current supported-country list does not list Uganda among unsupported supplier countries. Paddle advertises Merchant-of-Record checkout, subscription billing and tax/compliance handling at 5% + $0.50 per checkout transaction for pay-as-you-go. This is a good candidate for international subscriptions, subject to account onboarding, underwriting and payout verification.
- https://www.paddle.com/help/start/intro-to-paddle/which-countries-are-supported
- https://www.paddle.com/pricing

### Uganda and East Africa
Pesapal Uganda advertises card, bank-transfer and mobile-money acceptance in UGX and USD. Its Uganda business FAQ says settlements are paid to a bank account in the country of registration and can take up to 72 working hours; transaction fees are per transaction and should be confirmed in the merchant agreement.
- https://www.pesapal.com/ug/business
- https://www.pesapal.com/ug/business/faqs

Recommended architecture: keep Paddle as the global subscription/Merchant-of-Record route if approved, and Pesapal as a locally relevant payment option after merchant onboarding. Both must feed one internal billing ledger and entitlement service. Store gateway transaction IDs, provider, currency, gross/net amounts, fee, settlement and refund states. Do not grant credits from a browser redirect; verify signed server-side webhooks or authoritative transaction status.

Before going live, test a small real payment and refund on each approved gateway, verify settlement to the intended business bank account, reconcile fees and currencies, and document chargeback/refund handling. Do not assume account approval or payout capability from country-list presence alone.

## Go-to-market: first 90 days
### Days 1–15: launch readiness
- Freeze the first sellable workflow: create a short ad, generate, edit, render and export.
- Recruit 5–10 Uganda/East Africa agency and creator design partners.
- Complete one real end-to-end payment, credit reservation/settlement, refund and private export acceptance test.
- Publish honest capability matrix; hide disabled models and features.
- Create 3 strong demo campaigns (restaurant/product/e-commerce) using authorized assets.

### Days 16–45: paid pilot
- Offer a limited founding-customer cohort; sell monthly plans, not lifetime deals.
- Personally onboard agencies; capture time-to-first-export, successful export rate, repeat use, paid conversion and support burden.
- Publish short before/after case studies and weekly demo clips.
- Test referral credit only after abuse controls and unit economics are proven.

### Days 46–90: repeatable acquisition
- Focus on one winning vertical and one geographic segment before broad paid advertising.
- Build SEO landing pages around concrete jobs (product video ads, social campaign variations, agency video workflow).
- Run small, capped paid experiments only after tracking signup → first project → first export → paid conversion.
- Offer agency workspace demos and annual discounts only after retention is measured.

## Launch gates
Do not claim commercial readiness until:
1. A new customer can register, subscribe, create a campaign, generate with an allowed provider, edit, export privately and view a receipt.
2. Payment webhooks, credit grants, reservations, settlement, refunds and duplicate-event replay are tested.
3. Model pricing, provider costs, retries and customer-level margin are visible to the owner.
4. Disabled/unconfigured providers cannot be selected or billed.
5. Private media access, tenant isolation, backups and recovery are verified.
6. Support, terms, privacy, acceptable-use, refund and commercial-use rights are published.

## Owner dashboard metrics
Track weekly: MRR, paid conversion, churn, expansion revenue, ARPA, CAC by channel, LTV, gross margin, contribution margin per generation, provider cost variance, failed generation rate, refund/chargeback rate, time-to-first-export, exports per paid account and agency seat utilization.

Decision rule: scale marketing only when the chosen acquisition channel produces positive expected contribution after CAC payback and cohorts retain. Do not optimize vanity signups at the expense of generation margin.
