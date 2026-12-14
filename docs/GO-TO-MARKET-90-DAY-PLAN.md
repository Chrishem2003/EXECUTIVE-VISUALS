# Executive Visuals — 90-day go-to-market and profit plan

**Prepared:** 13 December 2026  
**Status:** commercial operating plan; proposed prices and targets are experiments, not live offers or a commitment to activate checkout.

## 1. Positioning

Sell the completed creative outcome, not access to a list of AI models.

**Positioning statement:** Executive Visuals is a connected creative-production workspace for creators and agencies to plan campaigns, develop storyboards, create visual assets, finish edits and deliver reviewed content from one project.

The strongest initial wedge is small creative agencies and social-content studios. They already have recurring client demand, understand production workflows and can evaluate the value of fewer handoffs, faster revisions and consistent brand context.

Do not claim that every provider, generation mode, export path or payment method is production-ready. Advertise only capabilities whose complete customer path has passed acceptance.

## 2. Target customers and first offers

Prioritize customers in this order:

1. **Boutique marketing/video agencies (2–10 people):** recurring client campaigns, multiple deliverables, approval loops and brand continuity.
2. **Independent video/content creators:** frequent short-form production and repeatable formats.
3. **In-house marketing teams:** product launches, social campaigns and localized variants.
4. **Larger agencies/enterprise:** pursue after multi-workspace permissions, billing, support and operational controls are accepted.

Start with five design partners rather than broad paid advertising. Aim for three agencies and two independent creators. Use their real briefs and obtain permission before publishing any work as a case study.

### Offer architecture to test

| Package | Test price | Intended value |
|---|---:|---|
| Creator | $9/month | Personal workspace and bounded usage |
| Professional | $29/month | Repeatable solo production and project history |
| Studio | $79/month | Small-team collaboration and brand context |
| Agency | $199/month | Client-oriented workflows, approvals and team usage |
| Enterprise | Quoted | Contracted capacity, security and support |

These are price hypotheses, not published checkout prices. Validate willingness to pay and actual cost-to-serve before launch. Do not promise a fixed credit allowance until model-specific rate cards, provider settlement and the credit ledger reconcile.

### Payment-fee pressure and competitor benchmark

Runway's official pricing page currently lists monthly Standard at $15, Pro at $35 and Max at $95 (with lower annual-billing equivalents shown separately). Its included monthly credit pools are 625, 2,250 and 9,500 respectively. Treat this as a benchmark for customer expectations, not a direct credit-for-credit comparison: provider mix, clip duration, resolution and retry behavior differ.

Paddle's published pay-as-you-go price is 5% + $0.50 per checkout transaction. On that published schedule, the illustrative amount remaining after the transaction fee is:

| Gross monthly price | Illustrative fee | After transaction fee |
|---:|---:|---:|
| $9 | $0.95 | $8.05 |
| $29 | $1.95 | $27.05 |
| $79 | $4.45 | $74.55 |
| $199 | $10.45 | $188.55 |

These figures exclude taxes, refunds, currency conversion, bank payout fees, provider costs, support and fixed overhead. They are not contribution profit. The fixed $0.50 component makes low-price monthly subscriptions proportionally more expensive, so consider annual billing only after retention is proven, or use higher-value prepaid campaign packages for customers with very small monthly spend. Confirm the current Paddle contract and merchant eligibility before launch. Pesapal's current Uganda business pages describe per-transaction pricing but do not publish a numerical merchant rate. Its business FAQ says the fee is available on its pricing page and describes settlement within up to 72 working hours. Obtain a written merchant quote for cards and each mobile-money method, confirm any tax treatment, settlement currency and payout timing, and do not substitute old archived rates. Sources: [Pesapal Uganda business FAQ](https://www.pesapal.com/ug/business/faqs), [Pesapal Uganda online payments](https://www.pesapal.com/ug/business/online).

Sources: [Runway official pricing](https://runway.com/pricing), [Paddle official pricing](https://www.paddle.com/pricing).

Offer an additional **managed campaign package** for customers who value a finished deliverable more than self-service tooling. Quote it against an approved scope, revision count, duration, aspect ratios, turnaround and actual provider/render costs. This can generate early service revenue while self-service workflows mature.

## 3. Competitive position

Runway's official pricing page currently lists Standard at $15 monthly (or $12/month on annual billing), Pro at $35 monthly (or $28 annual equivalent), and Max at $95 monthly (or $76 annual equivalent). It publishes model-specific credit costs and bundles creative collaboration, storage and production tools.

Higgsfield's agency/team positioning emphasizes pooled team credits, shared assets and client workspaces. This reinforces that agencies buy collaboration and production control, not simply model access.

Executive Visuals should differentiate with:
- One connected brief → storyboard → asset → timeline → review → delivery path.
- Brand and campaign continuity across deliverables.
- Human approvals and rights/consent evidence before publishing.
- Clear per-job estimates, spend limits and actual-cost reconciliation.
- Project-level visibility into revisions, cost per approved deliverable and contribution.

Do not compare one Executive Visuals credit directly with a competitor credit. Model mix, output length, resolution, concurrency, storage and rollover differ.

### Current competitor price anchors (US list prices, checked 13 December 2026)

- **Higgsfield individual:** Starter $19/month (270 credits), Plus $59/month (1,200 credits), Ultra from $129/month (3,000 credits, with higher credit options). Its published business tiers include Team at $79 per seat/month and Scale at $215 per seat/month. The company's own pricing explainer says model, duration and resolution change the credit cost. Treat the blog's October 2026 figures as a dated benchmark and verify the live regional checkout before quoting.
- **Runway individual:** Standard $15/month (625 credits), Pro $35/month (2,250 credits), Max $95/month (9,500 credits) on monthly billing. Annual equivalents are lower. Its official page lists model-specific credit costs and other included production features.

**Pricing decision:** Keep the proposed $9 / $29 / $79 / $199 ladder as willingness-to-pay hypotheses, not fixed unlimited plans. The $199 Agency tier must not imply unlimited generation or unlimited seats. Before publishing it, specify included seats, shared workspace limits, monthly allowance, concurrency, storage, and paid overage/top-up rules. For teams, prefer a base workspace fee plus seats and usage-based credits if that is what the cost model supports. Keep high-variance video and premium models quoted per approved job until real provider invoices establish stable unit costs.

Do not claim credit parity with competitors: one credit is not a common unit across providers. Compare customer-facing outputs (approved 5-second 1080p clip, image, revision, finished deliverable), included workflow features and actual out-of-pocket cost instead.

Sources: [Higgsfield pricing explainer (24 October 2026)](https://higgsfield.ai/blog/higgsfield-pricing-explained), [Runway official pricing](https://runway.com/pricing), [Runway credit guide](https://help.runwayml.com/hc/en-us/articles/15124877443219-How-do-credits-work).

## 4. Pricing and unit economics

Calculate each job's variable cost from evidence:

```
variable_cost =
  provider_charge
  + retry_and_recovery_charge
  + render_and_worker_cost
  + storage_and_egress
  + payment_processing_fee
  + variable_support_cost

net_revenue =
  cash_collected
  - taxes_collected_on_behalf
  - refunds
  - payment_reversals

contribution = net_revenue - variable_cost
contribution_margin = contribution / net_revenue
```

For a target contribution margin of 65%, the minimum net price before fixed overhead is:

```
price_floor = variable_cost / (1 - 0.65)
```

Example: if a particular approved job costs $3.00 in total variable cost, the minimum net price at a 65% target margin is approximately $8.57. This is an illustration, not a provider quote or customer price.

Rules:
- Set a cost-based price floor per model, resolution, duration and workflow.
- Use conservative caps for high-variance video, voice, 4K and multi-pass jobs.
- Show the estimate and settings before submission; require explicit approval for paid work.
- Reserve credits before provider submission; settle actual cost once; release unused reservation on failure/cancellation.
- Separate subscription entitlements from purchased top-ups.
- Treat unused purchased credits as an outstanding liability until redeemed under the accounting policy.
- Report margin by provider/model, customer, plan, job and approved deliverable. An overall average can hide loss-making workloads.
- Never advertise unlimited expensive generations.

## 5. 90-day execution plan

### Days 1–15 — validate demand

- Recruit five design partners: three agencies and two independent creators.
- Interview each about monthly campaign volume, deliverables, revisions, current tools and spend.
- Run a structured demo using sample assets or customer-authorized content.
- Confirm the first paid use case and define the exact deliverable.
- Record baseline cost and time for each step.

**Exit gate:** at least three partners confirm a repeatable paid problem and agree to a scoped pilot.

### Days 16–30 — deliver paid-pilot candidates

- Produce three complete pilot campaigns with human review.
- Track time to first usable output, approval rate, revision count, direct cost and delivery time.
- Obtain written permission for any customer logo, footage, likeness, voice or public case study.
- Convert each successful pilot into a monthly workflow proposal.

**Exit gate:** at least two repeatable workflows have known delivery costs and a positive contribution at the proposed price.

### Days 31–60 — convert and retain

- Convert the strongest pilots into paying customers using an approved payment route or a properly documented manual invoice.
- Publish two case studies only with customer approval and measurable evidence.
- Add an agency referral offer funded from collected revenue, not assumed lifetime value.
- Introduce top-up credits only after reservation, settlement, refund and webhook reconciliation pass acceptance.

**Exit gate:** five paying customers or a smaller number of profitable managed-service contracts, with no unresolved credit or provider-cost discrepancy.

### Days 61–90 — scale acquisition carefully

- Publish short workflow demonstrations and before/after campaign breakdowns.
- Build partnerships with local marketing agencies, production freelancers and social-media managers.
- Test narrowly targeted LinkedIn, Instagram and creator-community campaigns with a fixed, pre-approved budget.
- Track cost per qualified lead, demo-to-pilot conversion, pilot-to-paid conversion and payback period.
- Increase advertising only when customer acquisition cost is recovered from observed contribution, not projected revenue.

**Exit gate:** repeatable acquisition channel, positive cohort contribution and stable delivery quality.

## 6. Uganda and international payments

Treat payment-provider approval and payout verification as a launch dependency, not an assumption.

- **Pesapal Uganda:** its official business FAQ describes card and mobile-money acceptance, a merchant agreement and documentation, and settlement to a bank account in the country of business registration. It states settlement can take up to 72 working hours. Confirm the current merchant fees, account eligibility, supported currencies and required documents directly before enabling live checkout.
- **Paddle:** Uganda does not appear on Paddle's current unsupported supplier-country list. Paddle describes monthly payouts, with a minimum threshold of $100 and wire transfer or Payoneer payout options. This is not a guarantee of account approval or payout to a particular Ugandan bank; complete onboarding and verify payout details before relying on it.
- Keep sandbox credentials and webhook routes separate from production. Do not activate live checkout until subscription lifecycle, duplicate webhook protection, entitlements, credit grants, refunds and reconciliation are tested.

## 7. Dashboard metrics

Review weekly:

| Metric | Why it matters |
|---|---|
| Qualified leads and demos | Demand quality |
| First-value activation | Whether customers reach a useful output |
| Time to first approved deliverable | Product value and friction |
| Pilot-to-paid conversion | Willingness to pay |
| Monthly recurring revenue | Subscription traction |
| Revenue per active customer | Account value |
| Contribution margin by model/job | Actual profitability |
| Cost per approved deliverable | Customer outcome economics |
| Revisions and support minutes | Hidden delivery cost |
| Refunds, failures and chargebacks | Reliability and cash leakage |
| 30/60/90-day retention | Sustainable growth |

Do not report simulated usage, planned subscriptions or unredeemed credits as realized revenue.

## 8. Launch gates and non-negotiables

Before paid self-service launch:
- Complete the single authoritative workflow execution path and worker recovery.
- Pass real staging private-storage and tenant-isolation acceptance.
- Pass exact quote → approval → reservation → provider execution → actual-cost settlement.
- Verify payment webhook replay protection, subscription entitlements and refunds.
- Verify backup/restore, monitoring and operational alerts.
- Complete the customer journey through editing, review and delivery.
- Publish accurate plan limits, credit policy, privacy terms, commercial rights and support expectations.

Preserve the existing production and canonical staging services. No paid infrastructure, live provider spending, production migrations or production deployment is implied by this plan.

## 9. Source references

- Runway official pricing: https://runway.com/pricing
- Higgsfield agency/team comparison: https://higgsfield.ai/blog/best-ai-video-platforms-agencies
- Paddle supported supplier countries: https://www.paddle.com/help/start/intro-to-paddle/which-countries-are-supported-by-paddle
- Paddle payout schedule and threshold: https://www.paddle.com/help/manage/get-paid/when-and-how-do-i-get-paid
- Pesapal Uganda business FAQs: https://www.pesapal.com/ug/business/faqs
- Pesapal Uganda business solutions: https://www.pesapal.com/ug/business
