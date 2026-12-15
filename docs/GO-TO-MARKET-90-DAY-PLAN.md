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

- **Higgsfield individual:** its official live pricing page currently shows a Basic offer at $9/month billed yearly, with 120 monthly credits. The page has a monthly/annual toggle; the retrieved live page does not establish all current monthly tier prices or current Team pricing. Do not treat the $9 annual equivalent as a monthly-billing price, and verify the selected billing toggle, regional checkout, taxes and plan entitlements before quoting. Higgsfield's official API comparison page lists Seedance 2.5 text/image-to-video at $0.118/output second for 480p and Kling 3.0 Turbo at $0.105/second for 1080p; its own page says the comparison is based on prices as of 16 September 2026, so use these only as dated reference points, not a live supplier quote.
- **Runway individual:** Standard $15/month (625 credits), Pro $35/month (2,250 credits), Max $95/month (9,500 credits) on monthly billing. Annual equivalents are lower. Its official page lists model-specific credit costs and other included production features.

**Pricing decision:** Keep the proposed $9 / $29 / $79 / $199 ladder as willingness-to-pay hypotheses, not fixed unlimited plans. The $199 Agency tier must not imply unlimited generation or unlimited seats. Before publishing it, specify included seats, shared workspace limits, monthly allowance, concurrency, storage, and paid overage/top-up rules. For teams, prefer a base workspace fee plus seats and usage-based credits if that is what the cost model supports. Keep high-variance video and premium models quoted per approved job until real provider invoices establish stable unit costs.

Do not claim credit parity with competitors: one credit is not a common unit across providers. Compare customer-facing outputs (approved 5-second 1080p clip, image, revision, finished deliverable), included workflow features and actual out-of-pocket cost instead.

Sources: [Higgsfield official individual pricing](https://higgsfield.ai/ai-video), [Higgsfield official API pricing comparison](https://open.higgsfield.ai/pricing; comparison dated 16 September 2026), [Runway official pricing](https://runway.com/pricing), [Runway credit guide](https://help.runwayml.com/hc/en-us/articles/15124877443219-How-do-credits-work).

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

## 4A. Live model-cost stress test (12 December 2026)

A public list-price comparison published by Runway Dev and current as of 12 December 2026 estimates these model costs: Seedance 2.5 at 1080p is $0.68/output second through Runway Dev and $0.569 at the maker API; Kling 4.0 at 1080p is $0.235/second; Wan 3.0 at 1080p is $0.20/second; Gemini Omni Flash 1.1 at 720p is $0.10/second. These are list-price reference points before volume discounts, retries, rendering, storage, egress, payment fees or support. Do not substitute a different Gemini model/version or infer an unlisted resolution price. Actual provider contracts, billing units, duration/resolution multipliers and account-specific rates must be verified before a quote is shown.

| Model / route | Reference provider cost per second | 5-second provider cost | Minimum net selling price at 60% contribution margin* |
|---|---:|---:|---:|
| Seedance 2.5 — Runway Dev, 1080p | $0.680 | $3.40 | $8.50 |
| Seedance 2.5 — maker API, 1080p | $0.569 | $2.845 | $7.12 |
| Kling 4.0 — Runway Dev, 1080p | $0.235 | $1.175 | $2.94 |
| Wan 3.0 — Runway Dev, 1080p | $0.200 | $1.00 | $2.50 |
| Gemini Omni Flash 1.1 — Runway Dev, 720p | $0.100 | $0.50 | $1.25 |

*Illustrative arithmetic only: provider cost divided by (1 − 0.60). It excludes every other variable cost, so the actual quote floor must be higher. A 10-second Seedance 2.5 clip at the $0.68/sec reference already costs $6.80 in provider charges alone; its 60%-margin floor is $17.00 before retries, rendering, storage, payment fees or support.

**Product and pricing consequences**
- Do not include a premium Seedance 2.5 generation in a low-priced flat subscription as if all models cost the same.
- Display the exact model, duration, resolution, expected credit debit and cash-equivalent price before submission. Require user approval before paid execution.
- Use separate model-specific credit rates and hard spend ceilings. Recompute the quote if the model, duration, resolution or input settings change.
- Reserve the approved amount before submission; settle from the provider's actual charge; release unused reservation on failure/cancellation; reconcile provider invoices.
- Keep premium/high-variance models pay-as-you-go or quote-per-job until enough invoice history exists to set a safe allowance.
- Treat retries as billable cost unless the provider confirms no charge; never assume a failed API response means no provider charge.
- Runway's current published plans show 625 / 2,250 / 9,500 monthly credits for Standard / Pro / Max, while the official credit guide says 12 credits per second for Gen-4.5. Competitor credits are not a common unit; compare cost per approved output, not raw credit counts.

AI products carry meaningful inference and support COGS. Bessemer's 2026 AI pricing playbook describes hybrid base-subscription plus usage/outcome pricing as a practical early approach and notes that AI gross margins commonly differ from traditional 80–90% SaaS margins. Use this as directional context, not as a target or promise. Executive Visuals should optimize for positive contribution by job and customer before scaling volume.

Sources checked 13 December 2026:
- Runway Dev model/API list-price comparison (prices current 12 December 2026; includes Seedance 2.5, Kling 4.0, Wan 3.0 and Gemini Omni Flash 1.1): https://dev.runwayml.com/learn/ai-video-api-pricing
- Runway Dev live model price sheet: https://dev.runway.com/pricing
- Higgsfield live individual and Team pricing presentation (annual-billing prices; verify the monthly toggle before quoting): https://higgsfield.ai/ai-video
- Runway official pricing and model credit rates: https://runway.com/pricing
- Runway official credit guide: https://help.runwayml.com/hc/en-us/articles/15124877443219-How-do-credits-work
- Bessemer 2026 AI pricing playbook: https://www.bvp.com/atlas/the-ai-pricing-and-monetization-playbook
- Higgsfield live pricing page: https://higgsfield.ai/ai-video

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

## 6A. Payment-provider decision update (15 December 2026)

This addendum supersedes any assumption that a payment provider is already approved or configured.

### Recommended evaluation order

1. **Paddle for international SaaS subscriptions**, conditional on a successful seller application and payout verification. Paddle's published pay-as-you-go rate is 5% + $0.50 per checkout transaction. A current independent Uganda seller-country check lists Paddle as potentially available for software businesses, but approval is subject to Paddle's review; this is not a guarantee of onboarding or a specific payout rail. Confirm the unsupported-country policy, required business documents, payout route, currency conversion and payout threshold directly with Paddle before committing the checkout implementation.
2. **Pesapal Uganda for local UGX/USD collection and mobile-money reach**, conditional on an approved Ugandan merchant account. Its official Uganda business page lists UGX and USD acceptance, Mastercard/Visa/AMEX and mobile money/bank transfer options. Its FAQ says a business merchant agreement and supporting documents are required; transaction fees are quoted rather than published as a numeric rate, and its stated bank settlement window is up to 72 working hours. Obtain a written quote covering cards and each mobile-money rail.
3. **Do not assume Stripe is available to a Uganda-registered seller.** Do not build a workaround based on an unowned foreign entity or another person's account.

### Payment economics and launch controls

Paddle's published fee produces the following illustrative net amounts before tax, refunds, foreign-exchange, payout, provider and infrastructure costs:

| Checkout amount | Published fee formula | Amount after fee |
|---:|---:|---:|
| $9.00 | 5% + $0.50 | $8.05 |
| $29.00 | 5% + $0.50 | $27.05 |
| $79.00 | 5% + $0.50 | $74.55 |
| $199.00 | 5% + $0.50 | $188.55 |

For small subscriptions, the fixed fee is material. Keep expensive generation as separately quoted/credited usage, encourage higher-value campaign packages where appropriate, and do not confuse post-processing-fee revenue with contribution profit.

Before enabling either provider in production, collect written evidence for: seller approval; supported merchant country and business type; settlement currency and beneficiary account; all transaction, refund, chargeback and payout fees; recurring-payment support; webhook signature verification; refund API behavior; and the provider's production support path. Test sandbox webhook replay, duplicate event handling, subscription cancellation/past-due states, refund reversals, credit-grant idempotency and ledger reconciliation before live checkout.

### Additional merchant-of-record candidate: Dodo Payments (Uganda)

Dodo's current official accepted-country list explicitly includes Uganda. Eligibility is not determined by incorporation alone: for a registered entity, every director and beneficial owner must verify with a government-issued identity document from an accepted country, and the incorporation country must also qualify. Confirm the exact ownership/KYC facts with Dodo before building or enabling a live integration.

Dodo's published Standard pricing is 4% + $0.40 for domestic US card/wallet transactions, with +1.5% for international cards/APMs and +0.5% for subscriptions, add-ons and usage-based billing. Its pricing page also lists $1 per refund, $30 per dispute, a $25 USD SWIFT payout fee for non-US businesses, and a $5 fee for payouts below $1,000. Do not apply the US domestic headline rate to a Ugandan or international customer mix; calculate the actual fee schedule for the approved account, currency and payment method.

#### Illustrative subscription fee comparison

For a simple international-card subscription scenario, Dodo's published fee components total 6% + $0.40 (4% + $0.40 base, +1.5% international, +0.5% subscription). Paddle publishes 5% + $0.50. Applying those formulas to the proposed plan prices gives:

| Plan price | Dodo estimated fee | Dodo after fee | Paddle fee | Paddle after fee |
|---:|---:|---:|---:|---:|
| $9 | $0.94 | $8.06 | $0.95 | $8.05 |
| $29 | $2.14 | $26.86 | $1.95 | $27.05 |
| $79 | $5.14 | $73.86 | $4.45 | $74.55 |
| $199 | $12.34 | $186.66 | $10.45 | $188.55 |

These are formula illustrations only, not a provider quote or net profit. They exclude payout/SWIFT and FX costs, refunds, disputes, tax, chargeback losses, provider generation, storage, support and infrastructure. Under these published headline assumptions, Paddle is marginally cheaper for international subscription checkouts above the entry tier; Dodo's domestic US base rate can be cheaper, but it is not the right assumption for an Uganda-based seller serving international cards. Select only after written seller eligibility, AI-video product approval, actual payout rail and full fee schedule are confirmed.


**Product-policy gate:** Dodo explicitly welcomes SaaS and AI products, but AI content-generation tools (including video, image, text and voice) are a review-required category. Before selecting it as the primary MoR, send Dodo a truthful product description and demo of Executive Visuals, including provider routing, customer uploads, generated-media policies, voice features and rights controls. Obtain written category approval. Do not misclassify the product or activate billing while review is pending.

Decision: keep Dodo as a candidate alongside Paddle, not as an assumed approved provider. Prefer the provider that confirms (1) Uganda seller/beneficial-owner eligibility, (2) AI video SaaS acceptance in writing, (3) viable payout rail and settlement currency, and (4) lowest all-in fee for the expected customer geography and subscription mix. Pesapal remains the local-processing candidate for UGX/mobile-money customers, subject to merchant onboarding and written pricing.

### Current official references

- Paddle published pricing: https://www.paddle.com/pricing
- Paddle supplier-country eligibility: https://www.paddle.com/help/start/intro-to-paddle/which-countries-are-supported-by-paddle
- Uganda seller-country research (secondary source; confirm directly with Paddle): https://getpaidatlas.com/country/uganda
- Pesapal Uganda business solutions: https://www.pesapal.com/ug/business
- Pesapal Uganda merchant FAQ: https://www.pesapal.com/ug/business/faqs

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
