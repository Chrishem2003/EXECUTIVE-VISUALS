# Commercial launch and unit-economics plan

**Status:** planning baseline; not an authorization to activate billing, paid provider calls, or production deployment.  
**Prepared:** 12 December 2026  
**Product:** Executive Visuals

## 1. Commercial thesis

Executive Visuals should compete as a governed creative-production workspace, not as a low-price wrapper around individual generation models. The customer outcome is a campaign or finished deliverable: brief, concepts, storyboard, brand-consistent assets, video/image generation, timeline finishing, voice/audio, review, and delivery.

The differentiation to prove in customer trials:

- A single project workspace from brief through approved deliverables.
- Choice of generation models behind one consistent workflow.
- Editable timeline, audio, captions, and export rather than isolated clips.
- Brand/campaign context and reusable assets.
- Team approvals, auditability, private asset handling, and predictable spend.

Do not market a capability as available until its end-to-end customer path has passed acceptance. A model adapter or green unit test is not evidence that customers can generate, receive, and pay for an output.

## 2. Competitive pricing and feature reference

Prices and product features below were checked against official vendor pages on 12 December 2026. They are snapshots, not a recommendation to match every feature. Confirm checkout currency, tax, annual/monthly billing, promotions, and regional availability before publishing comparisons.

| Competitor | Public plan reference | Published price context |
|---|---|---|
| Runway | Standard | $12/month billed annually; $15 monthly |
| Runway | Pro | $28/month billed annually; $35 monthly |
| Runway | Max | $76/month billed annually; $95 monthly |
| Runway | Team | $55/seat/month annual equivalent; $69 monthly; 2-seat minimum |
| Higgsfield | Starter | $19/month billed yearly; 270 credits/month |
| Higgsfield | Plus | $45/month annual equivalent; 1,200 credits/month (regular monthly price $59) |
| Higgsfield | Ultra | $90/month annual equivalent; 3,000 credits/month (regular monthly price $129) |
| Higgsfield | Team | $65/seat/month billed yearly; two-seat starting configuration (monthly price $79/seat) |

### What the competitor packaging actually sells

Runway's official page lists 625 monthly credits on Standard, 2,250 on Pro, and 9,500 on Max. It also lists 13,800 monthly credits for Team, with a two-seat minimum and $110/month starting total on annual billing. Team includes shared projects/Brand Kits, frame-accurate comments, connectors, and priority support. Paid plans include Runway Ads to create, test, and publish ad variations using existing credits.

Runway also publishes model-specific credit costs, illustrating why one flat "generation" allowance is misleading. Its current examples include:
- Gen-4.5: 60 credits per 5 seconds.
- Aleph 2.0: 140 credits per 5 seconds.
- Kling 4.0 1080p: 118 credits per 5 seconds.
- Nano Banana Pro 2K: 20 credits per image in one listed configuration.

Runway's page currently equates the annual Standard, Pro, and Max credit allowances to approximately 53, 192, and 814 five-second Aleph 2.0 videos respectively. These are vendor credit calculations, not provider-cost equivalents and not a basis for Executive Visuals' credit conversion.

### Implications for Executive Visuals

1. Do not compete on model count alone. Established competitors already bundle model access, creative workflows, asset storage, and ad-specific features.
2. Differentiate around the full campaign lifecycle: brief → storyboard → on-brand assets → generation → timeline finishing → review/approval → client-ready delivery.
3. Make campaign templates, brand continuity, collaboration, and completed deliverables the value proposition. Model selection should support that promise.
4. Publish per-model credit estimates and settings before submission. Never claim that a credit on Executive Visuals equals a competitor credit.
5. Consider a managed campaign package for agencies alongside subscriptions; it monetizes the outcome and can be priced against actual scope and delivery cost.

Higgsfield's current official pricing page also shows that subscription credits reset each billing cycle; annual plans refresh credits every 30 days. Its help centre says unused subscription credits do not roll over, while purchased credit packs expire after 90 days. Team packaging includes a shared workspace/credit pool, admin spend controls, SSO, delegated top-ups and analytics. These plan features and limits change, so re-check them immediately before publishing competitor comparisons.

Official references:
- Runway pricing and model credit examples: https://runway.com/pricing
- Runway plan guidance: https://help.runwayml.com/hc/en-us/articles/21664961171475-Which-plan-is-right-for-me
- Higgsfield pricing: https://higgsfield.ai/pricing
- Higgsfield team plan: https://higgsfield.ai/team-plan
- Higgsfield credit rules: https://higgsfield.ai/creator-hub/help-center/credits/how-credits-work

Avoid claiming that credits or generations are directly comparable between vendors: model mix, resolution, duration, concurrency, rollover, storage, team seats, and promotional allowances differ.
## 3. Proposed Executive Visuals offer architecture

These are launch hypotheses to test with customers and actual provider cost data. They are not yet live prices or credit entitlements.

| Offer | Test price | Intended customer | Packaging principle |
|---|---:|---|---|
| Starter | $9/month | New creators | Small, bounded trial allowance; no costly default model |
| Professional | $29/month | Independent creators | Useful monthly allowance, project history, standard finishing |
| Studio | $79/month | Small production teams | Shared projects, brand assets, collaboration, larger allowance |
| Agency | $199/month | Agencies serving clients | Multiple seats, client workspaces, approvals, priority operations |
| Enterprise | Quote | Larger organizations | Contracted limits, security and support commitments |

Offer monthly and annual billing only after subscription lifecycle, cancellation, refund, tax, and entitlement handling have passed sandbox and staging acceptance. Annual discounts should be funded by lower churn/acquisition cost, not by hiding generation losses.

### Packaging rules

1. Never promise unlimited access to expensive generation models.
2. Show the credit estimate and relevant quality/duration settings before a customer submits a job.
3. Separate subscription entitlements from purchased top-up credits.
4. Make credit expiry, rollover, refunds, concurrency, and fair-use rules visible before checkout.
5. Gate expensive models and high resolutions by plan, verified payment, budget, and provider availability.
6. Offer an assisted campaign package or managed-service pilot for customers who value finished deliverables more than raw model access.

## 4. Unit economics and credit pricing

Do not set a universal credit-to-dollar conversion until the model/rate-card catalogue and actual-cost reconciliation are verified. Calculate cost for each normalized job quote.

For each job:

```
provider_cost = confirmed provider charge
+ retry/recovery charges
+ provider-specific ancillary charges

variable_cost = provider_cost
+ payment_processing_fee
+ storage_and_egress_cost
+ variable_render_or_worker_cost
+ variable_support_cost

net_revenue = cash_collected
- taxes_collected_on_behalf
- refunds
- payment reversals

contribution = net_revenue - variable_cost
contribution_margin = contribution / net_revenue
```

Use actual provider invoices/usage evidence where available. Estimates must be marked as estimates and must not be represented as settled cost.

### Internal margin guardrails (proposed)

- Target 60–70% contribution margin on repeatable self-service workloads where real cost data supports it.
- Require explicit owner review for any model/setting combination projected below the approved floor.
- Maintain a separate price floor for high-variance video, voice cloning, long duration, 4K, and multi-pass workflows.
- Do not use an average margin to hide loss-making models; report contribution by model, resolution, duration, plan, customer cohort, and job.
- Treat unused purchased credits as a liability; do not count them as earned revenue until the applicable accounting policy recognizes redemption.
- Track refunds, chargebacks, failed jobs, duplicate webhook events, and provider cost adjustments against the originating job.

The owner finance view should show gross receipts, taxes, fees, refunds, provider cost, storage/egress, contribution, unused-credit liability, and realized margin. Each figure must reconcile to immutable payment, job, provider-usage, and credit-ledger records.

## 5. Spend and billing controls required before paid launch

A production generation path is not commercially ready until all of the following are proven:

- A quote is calculated server-side from the exact model/version, inputs, duration, resolution, and options.
- Customer approval is bound to the immutable quote and input hash.
- Customer credits and provider budget are reserved atomically before submission.
- The durable worker owns submission; browser clients cannot call provider credentials.
- Ambiguous provider submissions are reconciled, never blindly retried.
- Webhooks are authenticated, replay-protected, and deduplicated.
- Actual provider cost is independently captured and reconciled.
- Output is validated and ingested into private storage before customer publication.
- Settlement, release, or refund is idempotent and tied to the same job identity.
- Tenant isolation and owner MFA/authorization pass acceptance.
- Payment sandbox tests prove subscription, top-up, cancellation, refund, and webhook replay behavior.

Keep every external provider disabled until its complete path has passed the above gates. A provider adapter alone is not launch-ready.

## 6. Initial customer acquisition: agency-first

Start with a narrow, measurable customer segment: small marketing agencies, social-media managers, and in-house teams that repeatedly produce product ads, social campaigns, and short promotional videos.

### Pilot offer

Recruit five design/marketing agencies for a structured pilot. Provide guided onboarding and a limited, owner-approved test allowance. In exchange, request weekly workflow feedback and permission to use approved, non-confidential outputs as case studies. Do not promise free unlimited generation.

The pilot should test whether customers will pay for completed campaign workflows, not simply whether they enjoy experimenting with models.

### 90-day sequence

**Days 1–15: prove one valuable workflow**
- Pick three repeatable use cases: product launch ad, short social campaign, and brand/promo video.
- Produce polished example campaigns with rights-cleared inputs and disclose AI-generated elements where appropriate.
- Create a concise landing page, pricing explanation, demo video, onboarding guide, and support contact.
- Interview at least 15 target buyers and recruit five pilot agencies.
- Do not run paid acquisition until activation and delivery work reliably.

**Days 16–45: convert pilots**
- Onboard each pilot with a real campaign brief and brand assets.
- Measure time from brief to first usable output, accepted deliverables, revision count, provider cost, and support time.
- Charge for a bounded campaign package or convert to a paid monthly plan only after the customer sees the value and the payment path is verified.
- Collect testimonials and case-study permissions separately.

**Days 46–90: repeat and scale**
- Publish case studies showing the brief, process, and final deliverable.
- Build referral partnerships with local agencies, freelancers, e-commerce sellers, and content studios.
- Test small paid campaigns only after landing-page conversion and customer contribution are measured.
- Expand model access and advertising spend only when cohort retention and contribution margin support it.

### Uganda seller payouts and local checkout

The payment choice must be evaluated from the seller's ability to collect and actually receive funds, not just from whether an API accepts a card.

**Paddle (global subscription Merchant of Record candidate):**
- Paddle's current unsupported-supplier-country list does not list Uganda. This is an eligibility signal, not a guarantee of approval; the seller, domain, business model and payout details still undergo Paddle review.
- Payouts are monthly. The minimum payout threshold is USD 100 (or GBP/EUR equivalent); Paddle sends payouts by the 15th after the monthly balance is processed, and banks may take up to three working days after dispatch.
- Paddle lists bank/wire transfer and Payoneer as payout methods. UGX is not among its supported payout currencies, so verify the actual USD/other supported-currency receiving route, bank conversion, intermediary fees and Payoneer eligibility before relying on Paddle for revenue collection.

**Pesapal Uganda (local checkout candidate):**
- Its Uganda business page advertises collection in UGX and USD, with cards, bank transfer and mobile money.
- Pesapal says business onboarding requires a business account, API integration, merchant agreement and supporting documents. Its Uganda FAQ says settlement is to a bank account in the country of business registration and may take up to 72 working hours (three working days).
- Obtain the actual merchant fee schedule and written confirmation of recurring/subscription support, refund handling and settlement details for the approved merchant account. Do not infer recurring billing support from one-off checkout support.

**Launch rule:** keep both integrations in sandbox until Paddle confirms the seller and payout route for the actual Uganda business/bank details, Pesapal approves the merchant account and fees, and signed webhook, duplicate-event, refund and entitlement tests pass. Do not enable live checkout or advertise a payment method before those checks.

Official references:
- Paddle supported seller countries: https://www.paddle.com/help/start/intro-to-paddle/which-countries-are-supported-by-paddle
- Paddle payout schedule and threshold: https://www.paddle.com/help/manage/get-paid/when-and-how-do-i-get-paid
- Paddle supported payout currencies: https://www.paddle.com/help/manage/get-paid/can-i-be-paid-in-my-local-currency
- Pesapal Uganda business payments: https://www.pesapal.com/ug/business
- Pesapal Uganda business FAQ: https://www.pesapal.com/ug/business/faqs

## 7. Launch funnel and operating metrics

Instrument the funnel by cohort and acquisition source:

1. Visitor → signup.
2. Signup → completed onboarding.
3. Onboarding → first project.
4. First project → first successful deliverable.
5. Deliverable → paid conversion.
6. Paid customer → second paid month.
7. Customer → referral or expansion.

Review weekly:

| Metric | Why it matters |
|---|---|
| Signup-to-first-deliverable rate | Product activation |
| Median time to first accepted output | Customer value and workflow friction |
| First-job success rate | Reliability |
| Paid conversion rate | Willingness to pay |
| Monthly recurring revenue and net revenue retention | Growth quality |
| Contribution margin by plan/model | Profitability |
| Provider cost per accepted deliverable | Cost control |
| Refund/chargeback rate | Billing trust |
| 30/60/90-day retention | Product-market fit |
| Support minutes per paying account | Service scalability |

Do not optimize vanity signups or generation count at the expense of paid retention and contribution.

## 8. Launch decision gates

The launch is **not approved** until each gate has evidence:

- [ ] Canonical staging service is verified on the intended release candidate without changing production.
- [ ] Supabase application state and Neon durable execution have one tested source of truth; no split SQLite workflow path remains active.
- [ ] Disposable PostgreSQL end-to-end tests cover all workflow families, retries, cancellation, approvals, worker crash/recovery, duplicate delivery, and tenant isolation.
- [ ] Private storage round-trip and cross-tenant denial are demonstrated.
- [ ] At least one owner-approved non-production provider job proves quote → approval → reservation → execution → private output → actual-cost reconciliation → settlement under a fixed spend ceiling.
- [ ] Paddle and local payment sandbox lifecycle tests pass, including webhook replay and refunds.
- [ ] Backup and restore evidence exists for the data actually being relied upon.
- [ ] Owner MFA, admin authorization, audit events, alerts, and customer support paths pass.
- [ ] Pricing/credit entitlements are calculated from verified model cost and reviewed margin floors.
- [ ] Terms, privacy, acceptable-use, refund, and AI-content disclosure policies are published and reviewed.
- [ ] Marketing claims match features that are actually enabled and available.

Production deployment, production migrations, paid infrastructure, live provider spending, and real customer billing require their own explicit approval after staging acceptance.

## 9. Positioning statement to test

**Executive Visuals turns a campaign brief into finished, brand-consistent creative — with model choice, editing, collaboration, approvals, and cost control in one workspace.**

Test this message against alternatives focused only on "access to many AI models." Lead with the customer deliverable and time saved; list model names as supporting capabilities, not the product's core value.

---

## Release note

This document is a commercial planning artifact. It does not claim the application is launch-ready, activate payment/provider features, change production resources, or approve customer billing. Update it only when verified product capability, provider cost evidence, and customer research justify a change.
