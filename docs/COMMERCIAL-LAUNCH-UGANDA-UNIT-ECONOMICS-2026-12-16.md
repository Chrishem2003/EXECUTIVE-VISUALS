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
- Higgsfield's current pricing page advertises Basic at $9/month, Plus at $29/month and Ultra at $59/month on annual billing; Team is advertised from $45/seat/month on annual billing.
- Higgsfield's October 2026 pricing explainer lists monthly-billing anchors of Starter $19, Plus $59 and Ultra from $129. The different figures reflect billing cadence/promotions and plan naming; never compare an annual headline against a monthly price.
- The official pricing page currently advertises 120 credits on Basic, 1,000 on Plus and 3,000 on Ultra at the displayed annual price points. Team includes pooled credits and workspace controls.

These are competitor reference points, not a direct unit-for-unit comparison. Their credit units, model mix, resolution, generation duration, concurrency and promotions differ. Source pages:
- https://runway.com/pricing
- https://higgsfield.ai/ai-video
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

### Live provider-cost stress test (Runway Dev list prices, checked 2026-12-15)

Runway Dev currently lists Seedance 2.5 at $0.68 per second for 1080p and Kling 4.0 at $0.235 per second for 1080p. A 10-second output therefore costs $6.80 or $2.35 respectively, before any input-reference charges or other delivery costs. These are provider API list prices, not subscription-plan credit equivalents.

A conservative three-take example (all three completed takes billed, only one delivered):
- Seedance 2.5 1080p: $20.40 provider cost for one accepted 10-second clip. At a 60% contribution-margin target, the minimum net revenue is $51.00. With Paddle's 5% + $0.50 fee, the illustrative customer price floor is about $54.21 before storage, egress, support, taxes and foreign-exchange costs.
- Kling 4.0 1080p: $7.05 provider cost for three 10-second takes. At the same margin target and fee assumption, the illustrative customer price floor is about $19.08 before those additional costs.

This is why Starter ($9) and Professional ($29) must not include unlimited premium video. Keep premium models metered and explicitly approved, use lower-cost models for routine drafts, cap concurrent jobs and per-account monthly provider exposure, and quote the complete workload (including reference-video duration and likely retries) before dispatch. Recompute these floors whenever the rate card, payment route, retry rate or output mix changes.

Sources: https://dev.runwayml.com/pricing and https://dev.runwayml.com/learn/seedance-2-5-api.

Use a preflight estimate and explicit approval before expensive tasks. Reserve credits atomically before provider submission; reconcile actual usage; release unused reservations only where provider billing semantics allow. Idempotent webhook processing must prevent duplicate subscription grants, top-ups and refunds. No unlimited generation until there is reliable per-model cost data and a strict fair-use ceiling.

## Payment strategy for a Uganda-based supplier
### Global subscriptions
Paddle's official supported-country policy excludes suppliers only from its published unsupported list; Uganda is not on that list. This makes Paddle a viable application candidate, not an approval guarantee. Paddle's pay-as-you-go checkout fee is 5% + $0.50 per transaction and includes Merchant-of-Record services such as checkout, subscription billing and tax/compliance handling. The fixed $0.50 materially affects low-priced plans: at $9 the headline fee is $0.95 (10.6%); at $29 it is $1.95 (6.7%); at $79 it is $4.45 (5.6%); at $199 it is $10.45 (5.3%), before provider costs and any currency conversion. Consider custom pricing or annual billing for very low-value transactions once volume justifies it.
- https://www.paddle.com/help/start/intro-to-paddle/which-countries-are-supported
- https://www.paddle.com/pricing

### Uganda and East Africa
Flutterwave's Uganda pricing page currently lists 3% for local wallet/mobile-money collections and 4.8% for local and international cards; it also lists payout fees (UGX 5,000 bank transfer, UGX 1,000 for mobile-money transfers below UGX 125,000, and 1.2% at or above that threshold). VAT and other applicable taxes may apply. These published fees are useful for modelling but onboarding, settlement and refund behaviour still require a merchant test.
- https://www.flutterwave.com/ug/pricing

Pesapal Uganda advertises card and mobile-money acceptance and UGX/USD support, but its public Uganda page does not state a numeric transaction fee; obtain a written quote before comparing it with Flutterwave.
- https://www.pesapal.com/ug/business/online

Recommended architecture: keep Paddle as the global subscription/Merchant-of-Record route if approved; pilot one local processor (Flutterwave or Pesapal) for Uganda/East Africa only after merchant onboarding and settlement verification. Do not implement two local gateways simultaneously before one is reconciled end-to-end. All routes must feed one internal billing ledger and entitlement service. Store gateway transaction IDs, provider, currency, gross/net amounts, fee, settlement and refund states. Do not grant credits from a browser redirect; verify signed server-side webhooks or authoritative transaction status.

Before going live, test a small real payment and refund on each approved gateway, verify settlement to the intended business bank account, reconcile fees and currencies, and document chargeback/refund handling. Do not assume account approval or payout capability from country-list presence alone.

## Packaging rules that protect contribution margin
- Starter at $9 is an acquisition tier, not an unlimited video plan. Include the editor, project workspace and a small allowance of low-cost image/text operations; sell premium video as metered credits.
- Creator at $29 should be the default paid conversion tier. Include a transparent monthly allowance sized from actual provider-cost distributions, then top-ups for premium models.
- Studio at $79 should monetize collaboration, brand kits, higher concurrency and shared billing; do not bundle unlimited generations.
- Agency at $199 should sell client workspaces, seats, approvals, pooled budgets, reporting and priority support. Charge additional seats and usage separately where needed.
- Set a model-level gross margin floor and a maximum loss per account. Reprice or disable a model when supplier pricing changes or measured margin falls below the floor.
- Offer annual discounts only after churn and support costs are known. Avoid lifetime deals and unlimited plans until there is reliable per-customer cost telemetry.

At the proposed plan prices, the Paddle checkout fee alone leaves approximately $8.05, $27.05, $74.55 and $188.55 respectively before generation, storage, support and other variable costs. The $9 plan therefore needs strict usage limits and cheap default operations.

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
