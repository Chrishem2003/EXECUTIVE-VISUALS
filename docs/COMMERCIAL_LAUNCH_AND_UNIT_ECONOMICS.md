# Executive Visuals — Commercial Launch and Unit Economics

**Planning baseline:** 15 December 2026  
**Purpose:** launch a focused, profitable AI production studio without subsidizing unbounded provider usage.

## 1. Positioning

Do not market Executive Visuals as another list of AI models. Position it as an **AI advertising production workspace** that takes a business from brief to campaign-ready deliverables:

1. Brief and campaign planning
2. Storyboards, shot lists and brand consistency
3. Image/video/audio generation through enabled providers
4. Timeline assembly, editing and captions
5. Quality checks, review and approvals
6. Export, delivery and reusable campaign assets

The initial wedge should be social-media and product-ad production for small agencies, creators and SMEs. Sell the finished workflow and time saved, not a promise that every model is always available.

## 2. Competitive price references

Official pricing pages checked 15 December 2026:

- [Runway pricing](https://runway.com/pricing): Standard $12/month, Pro $28/month and Max $76/month on the displayed annual-billing comparison. Credit consumption varies by model and output duration.
- [Higgsfield plans](https://higgsfield.ai/ai-video): Basic $9/month, Plus $29/month, Ultra $59/month and Team $45/seat/month on the displayed annual-billing offers. Plans package different monthly credit allowances, model access and concurrency.
- [Higgsfield API pricing](https://open.higgsfield.ai/pricing): model-level API prices are published separately and vary by model, mode, resolution and duration.

Prices, promotions, taxes and model access change. Re-check official pages before changing our public price list.

## 3. Proposed subscription ladder

These are launch price hypotheses in USD, not yet a promise of a fixed generation allowance.

| Plan | Monthly price | Customer | Packaging direction |
|---|---:|---|---|
| Free | $0 | Evaluation and onboarding | Limited starter credits, low-cost models, watermarked previews where licensing permits |
| Creator | $9 | Solo creator | Personal workspace, entry-level generation and standard exports |
| Professional | $29 | Active creator or freelancer | More credits, broader model access, commercial workflow and priority queue |
| Studio | $79 | Small production team | Shared projects, review, brand kits and team collaboration |
| Agency | $199 | Marketing agency | Multiple seats, pooled credits, client workspaces, approvals and usage reporting |
| Enterprise | Custom | Larger organizations | Contracted usage, access controls, API, support and negotiated service terms |

**Do not publish credit quantities until each enabled model has a dated, verified rate card and a successful cost-reservation/settlement test.** Model access should be explicitly marked available, limited or coming soon; never sell access to an adapter that is not live.

## 4. Unit economics and margin policy

Target a **70% gross margin on variable production revenue** as an initial operating objective. Treat 65% as a warning threshold requiring a pricing or cost review. These are management targets, not guaranteed outcomes.

For each operation, calculate direct cost from:

- Provider charge or verified provider usage receipt
- Render/compute time and measured internal compute cost
- Private storage, egress and media processing
- Payment processing and currency conversion
- Expected retry, refund and support allowance

Let:
- (C_f) = fixed variable costs per operation (provider + compute + storage + expected support/refund allowance)
- (f) = percentage payment fee
- (g) = target gross margin
- (P) = required customer price

Then a simplified price floor is:

[
P = \frac{C_f}{1-g-f}
]

Use the actual payment fee schedule and taxes for each payment route. If the denominator is zero or negative, the operation cannot be sold at the target margin.

### Mandatory billing controls

1. Quote the workflow before provider submission.
2. Reserve customer credits and provider budget atomically.
3. Reject runs when the quote, rate card or provider capability is missing or stale.
4. Use idempotency keys to prevent duplicate reservations and duplicate grants.
5. Record provider task IDs and immutable evidence.
6. Reconcile actual provider cost after completion.
7. Settle the customer's credits from measured usage, not optimistic estimates.
8. Refund only when the provider outcome and no-charge condition are independently verified.
9. Alert on any customer, model or campaign below the margin floor.
10. Never offer unlimited use of expensive models without a negotiated provider contract and enforceable fair-use limits.

Do not use a single flat credit price for all models. Price by model, duration, resolution, mode and other billable dimensions. Keep a dated cost snapshot with every quote so historical margin can be reconstructed.

## 5. Launch sequencing

### Phase A — controlled paid pilot

- Recruit 5–10 agencies, creators and SMEs for a supervised pilot.
- Offer a limited founding-customer rate for a fixed period, not lifetime discounts.
- Focus on 2–3 repeatable deliverables: product ads, short social campaigns and localized campaign variants.
- Track every job's estimated cost, actual cost, processing time, failure rate and customer satisfaction.
- Collect permission to publish customer examples and before/after case studies.

### Phase B — self-service launch

- Publish plan comparison, model availability, credit pricing and a transparent cost estimate before generation.
- Provide a short guided first project and a sample campaign template.
- Add top-ups only after the ledger and reconciliation path are proven.
- Publish support, refund, data retention, privacy, commercial-use and content-rights terms.
- Make it easy to downgrade or cancel subscriptions.

### Phase C — repeatable acquisition

Prioritize low-cost channels before paid ads:

1. Product demos showing brief → storyboard → generation → edit → final ad.
2. Short educational videos on TikTok, Instagram Reels and YouTube Shorts.
3. Direct outreach to local and regional agencies, e-commerce sellers and social-media managers.
4. Referral/affiliate rewards tied to paid, retained customers.
5. Search content for practical use cases such as product video ads, campaign localization and branded social content.
6. Agency case studies that quantify time saved and cost per approved deliverable.

Start paid acquisition only after conversion tracking, activation and gross-margin reporting work end-to-end.

## 6. Weekly commercial dashboard

Review these measures weekly:

| Metric | Why it matters |
|---|---|
| MRR and net new MRR | Recurring revenue trend |
| Trial-to-paid conversion | Onboarding and value clarity |
| Activation rate | Whether new customers complete a first deliverable |
| ARPA / plan mix | Revenue quality |
| Gross margin by customer and model | Whether growth is profitable |
| Provider cost per approved deliverable | Real production economics |
| Failed-job and refund rate | Reliability and leakage |
| Monthly logo churn and revenue churn | Retention |
| CAC and CAC payback | Acquisition efficiency |
| Support time per customer | Hidden service cost |

Use contribution margin after payment fees and direct delivery costs. Do not scale marketing based on sign-ups or gross revenue alone.

## 7. Release gates before public paid marketing

The following must be verified in the isolated staging environment before enabling broad customer acquisition:

- Dedicated durable workflow worker is composed and independently authenticated.
- Server-side quote, customer-credit reservation, provider budget reservation and actual-cost settlement work as one end-to-end path.
- Private asset upload/download round-trip, tenant isolation and deletion/cleanup are tested.
- Customer journey passes: create project → quote → approve → execute → review → timeline render → export → settle.
- Billing checkout, webhooks, renewals, cancellation, refunds and idempotent credit grants are verified.
- Production database migration away from SQLite is planned and tested with a restore exercise.
- Monitoring, alerting, backups and incident recovery are operational.
- Owner MFA, tenant authorization, audit trails and secret boundaries pass review.
- Provider commercial-use terms, model restrictions and customer content rights are documented.

The current integration candidate deliberately keeps durable workflow dispatch fail-closed until the dedicated workflow worker and financial admission/settlement path are ready. Do not disable that guard to meet a marketing date.

## 8. Payment-route strategy

Keep payment options aligned with the markets actually served:

- Uganda: prioritize a tested Mobile Money path and a verified local payment aggregator.
- International: enable card checkout through the selected global billing provider only after merchant onboarding, webhook verification, tax treatment and payout settlement are tested.
- Display prices and collect payments in supported currencies; disclose any conversion fees.
- Do not announce a payment method as available until a real staging checkout and webhook lifecycle have passed.

## 9. Go / no-go rule

Start a limited paid pilot only when the release gates in section 7 are met for the specific features being sold. Start broad paid marketing only after the first cohort demonstrates positive contribution margin, acceptable job reliability and repeat usage.

**Operating principle:** revenue growth is valuable only when each additional customer and generation contributes positive, measurable margin.
