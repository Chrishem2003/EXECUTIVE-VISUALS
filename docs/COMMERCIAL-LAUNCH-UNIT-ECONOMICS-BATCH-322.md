# Commercial launch economics and pricing guardrails — Batch 322

**Status:** launch proposal; not a live price change or billing configuration.

## Executive recommendation

Position Executive Visuals as a production workspace for creators, ecommerce teams and agencies—not as the cheapest single-model generator. The differentiator is the complete workflow: brief, storyboard, generate, edit, collaborate, approve, export and retain assets.

Keep the proposed public monthly plan anchors:

| Plan | Proposed monthly price | Intended customer |
|---|---:|---|
| Free | $0 | Product discovery and low-cost trial |
| Creator | $9 | Individual creator testing repeatable workflows |
| Professional | $29 | Freelancers and active content creators |
| Studio | $79 | Small production teams |
| Agency | $199 | Agencies managing multiple brands and clients |
| Enterprise | Custom | Larger teams, governance and negotiated usage |

These are packaging hypotheses, not activated subscriptions. Do not publish or charge these amounts until the corresponding entitlements, checkout, tax treatment, refunds and credit accounting pass staging acceptance.

## Competitor price reference

Higgsfield's official pricing Markdown was last updated December 16, 2026. Its U.S. price table currently lists:

| Plan | Included monthly credits | Monthly billing | Annual billing equivalent |
|---|---:|---:|---:|
| Starter | 270 | $19/month | $19/month ($228 billed yearly) |
| Plus | 1,200 | $47 first month, then $59/month | $30/month ($360 billed yearly) |
| Ultra | 3,000 | $79 first month, then $129/month | $45/month ($540 billed yearly) |
| Ultra | 6,000 | $150 first month, then $250/month | $80/month ($960 billed yearly) |
| Ultra | 9,000 | $225 first month, then $375/month | $119/month ($1,428 billed yearly) |
| Team | 1,000 per seat | $55/seat/month (list $79) | $45/seat/month ($539.98 billed yearly) |
| Scale | 2,500 per seat | $119.99/seat/month (list $215) | $80/seat/month ($960.02 billed yearly) |

Enterprise is custom. Prices are U.S. offers; other regions can differ. Higgsfield says subscription credits reset each cycle and do not roll over. Its unlimited/free-generation offers are restricted to its web product and may be subject to dynamic speed adjustments.

Source: https://higgsfield.ai/pricing.md (official pricing snapshot, last updated 2026-12-16).

Treat these as price-positioning references only. A competitor credit is not equivalent to an Executive Visuals credit; compare customer outcomes, workflow features, concurrency and commercial rights, not raw credit counts. The annual-equivalent price is not comparable to a month-to-month subscription without showing the annual commitment clearly.

## Runway subscription benchmark

Runway's official pricing page currently lists the following U.S. individual plans:

| Plan | Monthly billing | Annual-billing equivalent | Monthly credits |
|---|---:|---:|---:|
| Standard | $15/month | $12/month ($144 billed yearly) | 625 |
| Pro | $35/month | $28/month ($336 billed yearly) | 2,250 |
| Max | $95/month | $76/month ($912 billed yearly) | 9,500 |

The free tier includes 125 one-time credits. Standard and Pro monthly credits do not roll over; Max carries over up to one month of unused subscription credits. Paid plans include model access, generation concurrency, project/storage limits and other workflow capabilities that should be compared alongside price.

Source: https://runway.com/pricing (official page checked 2026-12-16).

### Positioning implications for Executive Visuals

- Keep the proposed $9 Starter only as a tightly capped entry plan; do not promise unrestricted frontier-model generations at this price.
- The $29 Creator plan can compete on workflow value against entry/mid-tier creator subscriptions, provided it includes usable editing, project storage and export capability.
- The $79 Studio plan should sell collaboration, brand consistency, reusable workflows and higher monthly production capacity—not merely a larger credit bucket.
- The $199 Agency plan should be priced around seats, client workspaces, approval/revision flows, brand kits and agency reporting. Define seat and usage limits explicitly.
- Offer top-up packs for variable provider usage, but price them from current model-specific USD rate cards and protect margin on every generation.
- Publish monthly and annual billing separately. Annual discounts should be funded by lower churn/collection costs, not by assuming all customers use less.

Do not copy Runway's credit numbers into Executive Visuals. Credits are platform-specific units, not a standardized measure of generation value or provider cost.

## Provider-cost examples

Runway Dev's published pricing states that one Runway credit costs $0.01. At the time of this review, the following five-second output-only examples apply:

| Model | Resolution | Provider credits | Approx. provider cost |
|---|---:|---:|---:|
| PixVerse V7 | 720p | 36 | $0.36 |
| PixVerse V7 | 1080p | 72 | $0.72 |
| HappyWan | 720p | 50 | $0.50 |
| HappyWan Prime | 720p | 70 | $0.70 |

Sources:
- https://docs.dev.runwayml.com/guides/pricing/
- https://docs.dev.runwayml.com/changelog/

Input/reference video can add cost. Never use these output-only figures as a universal quote for video-to-video jobs.

## Margin rule

Use 60% contribution/gross margin as an initial minimum target for model-driven variable costs; aim for 65–70% after actual usage, payment fees, storage, rendering, refunds and support data is available.

For a generation with verified variable cost (C), the minimum customer price at target margin (m) is:

`price = C / (1 - m)`

Examples at a 60% target, before taxes and other variable costs:

| Five-second job | Provider cost | Minimum sale price |
|---|---:|---:|
| PixVerse V7 720p | $0.36 | $0.90 |
| PixVerse V7 1080p | $0.72 | $1.80 |
| HappyWan 720p | $0.50 | $1.25 |
| HappyWan Prime 720p | $0.70 | $1.75 |

These are pricing floors, not recommended standalone retail prices. Add payment processing, render compute, storage/egress, retries, refunds, taxes and support before setting the final customer charge.

## Subscription credit budgets

For each plan, calculate a monthly variable-cost envelope rather than assigning arbitrary credit counts:

- Provider and other variable costs must fit within 40% of net subscription revenue at a 60% margin target.
- Reserve a portion of that envelope for rendering, storage/egress, payment fees and refunds before allocating provider-generation capacity.
- Set model/resolution-specific credit prices from current verified USD rate cards.
- Keep premium models and long-duration/high-resolution outputs more expensive.
- Offer one-time top-up packs with the same or slightly lower margin floor; do not discount below cost to drive usage.
- Do not advertise unlimited video generation on fixed-price plans.

## Rate-card precision limitation

The current durable rate-card ledger stores integer USD minor-unit rates. Provider prices that resolve to fractional cents (for example, HappyWan Prime's 4.08-cent input-video rate) cannot be represented exactly in that schema. Until a separately tested higher-precision rate-card migration is approved, any such rate used in a live ledger must be rounded upward conservatively or the model must remain disabled for billable generation. Do not silently round down or treat the non-billable preflight estimator as a settlement source.

## Important current accounting limitation

The existing margin-policy/alert foundation is not yet a complete AI gross-margin ledger. Its evaluator reads the latest subscription revenue snapshot and recorded direct service-cost events; AI provider usage and worker metering are explicitly not automatically included until reconciled into that service-cost ledger. Therefore, do not treat the current margin dashboard as authoritative per-model gross margin until provider-reported actual usage and reconciled invoice costs are attributed without double counting. This is a launch blocker for paid high-volume generation, not a reason to invent or allocate costs.

## Required commercial controls

1. Obtain a current, source-linked rate card for each provider/model/resolution/input mode. Reject missing, expired or stale evidence for billable work.
2. Quote before generation and reserve credits atomically against the approved maximum.
3. Record provider task IDs and authoritative usage receipts.
4. Settle against the immutable rate-card snapshot approved at quote time.
5. Refund unused reservations and failed jobs idempotently; never issue duplicate credit grants.
6. Apply customer, workspace and agency spend caps, concurrency limits and per-model maximum durations.
7. Track gross revenue, net revenue, provider COGS, render COGS, storage/egress, payment fees, refunds, contribution margin and gross margin by customer, plan and model.
8. Alert and pause a model when its verified rate changes or observed margin falls below the configured floor.

## Go-to-market sequence

### First 30 days: sell a narrow outcome
- Start with ecommerce product ads and short-form social campaigns for small brands and marketing agencies.
- Publish 3–5 complete before/after campaign examples made with the actual product.
- Offer a limited paid pilot to a small group of agencies; measure time-to-first-export, successful-generation rate, repeat usage and support burden.
- Make the landing page show the end-to-end workflow and finished exports, not a grid of disconnected AI features.

### Days 31–60: prove retention and unit economics
- Convert pilot customers to monthly Creator/Professional/Studio plans.
- Add referral credits only after successful paid conversion and keep referral rewards inside a capped acquisition budget.
- Measure cohort retention, paid conversion, revenue per customer, average provider COGS, gross margin and top-up attach rate.
- Remove or reprice workflows that repeatedly miss the margin floor.

### Days 61–90: scale what is profitable
- Focus marketing on the two customer segments with the best repeat purchase and contribution margin.
- Introduce agency workspaces, brand kits, client approvals and shared billing only when those capabilities are production-verified.
- Add annual discounts only when cash-flow and retention data justify them.
- Do not buy ads at scale until paid acquisition cost is recovered within the observed customer payback window.

## Launch gates

- [ ] Staging end-to-end: register → subscribe → checkout → reserve credits → generate → edit → export → settle.
- [ ] Verify Paddle and any supported local payment checkout, webhook signatures, idempotency, refunds and reconciliation.
- [ ] Verify tenant isolation, owner MFA, private media access and download accounting.
- [ ] Reconcile provider-reported actual usage and invoice-confirmed costs into the customer service-cost ledger without double counting; verify margin reporting by customer/model.
- [ ] Resolve fractional-cent rate-card precision (higher-precision ledger or conservative upward rounding) before enabling affected models for billable work.
- [ ] Verify rate cards and margin floors for every model enabled in the customer UI.
- [ ] Verify production PostgreSQL, durable object storage, backups and restore exercise.
- [ ] Verify monitoring and alerting for failed jobs, provider spend, queue age and payment events.
- [ ] Publish accurate terms, privacy, cancellation, refund and commercial-use disclosures.

**Release rule:** a model is sellable only when its provider access, input validation, verified rate card, usage receipt, credit reservation/settlement and customer-facing failure/refund path are all tested. A pricing estimator alone does not make a provider production-ready.
