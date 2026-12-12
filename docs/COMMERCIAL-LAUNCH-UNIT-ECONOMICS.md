# Commercial launch and unit-economics plan

**Status:** Decision framework only. It does not activate subscriptions, payment collection, provider generation, pricing environment variables, or production changes.

**Prepared:** 12 December 2026  
**Product:** Executive Visuals  
**Engineering dependency:** Batch 179 profit-protected generation and the existing customer-credit, provider-rate-card, subscription, financial-ledger and settlement services.

## 1. Positioning

Sell Executive Visuals as a production workspace for creators, small marketing teams and agencies—not as a cheap unlimited video-generation endpoint.

The customer outcome is a finished, reusable campaign:
- brief and creative direction;
- script, storyboard and shot planning;
- model/provider selection with visible cost before generation;
- image, video and audio generation;
- timeline editing, captions, graphics and brand application;
- review, approval, versioning and export;
- reusable assets and campaign reporting.

The differentiator is the connected production lifecycle, including cost controls and client delivery. A long list of model names is not a durable moat.

## 2. Competitive price observations

Snapshot checked 12 December 2026. Competitor prices and promotions change; re-check the official checkout before publishing comparisons.

| Competitor | Publicly displayed annual-billing reference | Implication |
|---|---:|---|
| Runway | Standard $12/month; Pro $28/month; Max $76/month; Team $55/seat/month | Customers expect model choice, credits, storage and collaboration to scale by tier. |
| Higgsfield | Basic $9/month; Plus $29/month; Ultra $59/month; Team $45/seat/month | Credits are metered by model/settings and teams receive shared workspaces and spend controls. |

Sources:
- Runway: https://app.runwayml.com/home?plan=standard
- Higgsfield: https://higgsfield.ai/ai-video

These are reference points, not a recommendation to match their credit economics. Provider costs, credit quantities and feature bundles differ. Do not advertise "unlimited" generation unless the exact workload, fair-use controls and margin have been proven.

## 3. Proposed initial subscription ladder

Keep the current proposed list prices as hypotheses pending cost simulation, checkout validation and customer interviews:

| Plan | Proposed price | Intended buyer | Packaging principle |
|---|---:|---|---|
| Starter Creator | $9/month | Individual testing a repeatable workflow | Small monthly allowance; basic projects; metered top-ups |
| Professional | $29/month | Active solo creator | More monthly credits, brand kit, higher concurrency and full editing workflow |
| Studio | $79/month | Small production team | Shared workspace, roles, review, larger credit pool and asset library |
| Agency | $199/month | Client-service agency | Multiple client workspaces, seats, approvals, brand separation and usage reporting |
| Enterprise | Custom | Larger organizations | Contracted limits, security review, support and negotiated volume |

The Starter plan should be an acquisition product, not a loss-leading unlimited plan. Paid plans should include subscription entitlements and a separately metered generation wallet. Promotional credits must be distinguishable from purchased credits and subscription allowances.

Before public launch, validate:
1. whether each plan's included credit allowance can cover its worst-case expected usage at the target margin;
2. storage, rendering, support, payment and tax costs;
3. plan duration/resolution/model entitlements and concurrency limits;
4. cancellation, refunds, proration, failed payments and credit expiry rules;
5. the actual Uganda merchant onboarding and payout path, plus international card acceptance.

## 4. Unit economics: one source of truth

Use the existing server-owned commercial quote and financial settlement path. Do not create a second wallet or provider-specific credit ledger.

For a job, define:
- (C): verified or quoted provider cost in the settlement currency;
- (R): retry/uncertainty reserve;
- (I): allocated infrastructure and storage cost;
- (F): fixed payment fee;
- (f): percentage payment fee;
- (m): target gross margin;
- (P): customer revenue before tax.

A starting quote relationship is:

[
P = \frac{C + R + I + F}{1 - f - m}
]

This is a pricing estimate, not proof of actual margin. Actual gross margin must use authoritative provider usage/invoice evidence and actual payment fees.

Required controls:
- resolve an exact provider, model, operation, dimensions, unit and current rate-card version;
- bind quote, user approval, request hash and maximum provider-spend ceiling;
- reserve the maximum customer-credit exposure before paid submission;
- submit once through the durable worker;
- reconcile callbacks and provider task IDs idempotently;
- settle against authoritative usage/invoice evidence;
- refund unused reservation only when the no-charge outcome is evidenced;
- quarantine ambiguous or over-cap outcomes for operator reconciliation;
- report revenue, provider cost, payment fees, infrastructure cost, refunds and realized gross profit separately.

No live generation until the complete quote → approval → reservation → submission → private ingestion → settlement path passes isolated staging acceptance.

## 5. Margin and usage policy

Initial management targets (to validate, not promises):
- target gross margin: 60% or better per billable workload;
- hard stop: no paid job with unknown/stale model pricing or missing maximum-exposure quote;
- per-job provider-spend ceiling and customer credit reservation;
- daily and monthly spend caps per account and global provider;
- concurrency limits by plan and provider;
- no automatic paid model substitution or fallback;
- no negative customer wallet from silent overage;
- alert on quote-vs-actual cost variance and margin deterioration.

A subscription's included credits should be derived from the lowest supported workload economics, not a marketing guess. Expensive models, high resolutions, long clips and multi-output jobs consume proportionally more credits. Show the exact credit cost and estimated price before the user confirms generation.

## 6. Launch sequence

### Gate A — product acceptance
- One complete customer journey works in isolated staging: sign-up, project, upload, brief, quote, approval, generation, edit, export and download.
- Tenant isolation and private object storage round-trip are verified.
- Worker cancellation, retries, duplicate callbacks and ambiguous provider submission are tested.
- Billing entitlements, credit reservation and settlement are tested with mocked provider transport and disposable PostgreSQL.
- No fake success states or sample-only controls in the paid path.

### Gate B — payment acceptance
- Verify merchant onboarding, supported countries, KYC, payout currency, settlement timing, chargebacks, refunds and webhook signatures.
- Run sandbox subscription purchase, renewal, failed payment, cancellation, refund and duplicate-webhook tests.
- Reconcile the payment processor's settlement report with the internal financial ledger.
- Do not assume a payment provider is launch-ready merely because an adapter exists.

### Gate C — controlled beta
- Invite 10–20 creators/agencies; use low spend caps and a limited allowlist of models.
- Measure activation, first-export completion, paid conversion, weekly active projects, repeat exports, support time and gross margin by model.
- Interview churned and paying users; fix the top three workflow blockers before paid acquisition.
- Offer a clearly bounded founding-customer discount rather than unlimited free generations.

### Gate D — public launch
- Publish feature pages, transparent credit examples, sample finished campaigns, terms, privacy, refund and commercial-use explanations.
- Start with creator demonstrations, agency outreach, local business pilots and referral partnerships.
- Scale paid ads only after observed conversion and contribution margin justify customer acquisition cost.
- Expand model/provider availability only after its rate card, output quality, reliability and settlement evidence are accepted.

## 7. Go-to-market experiments

Prioritize audiences with recurring content demand:
1. social media and performance-marketing agencies;
2. e-commerce sellers producing product ads;
3. independent creators and small studios;
4. local service businesses that need recurring promotional videos.

First experiments:
- 10 direct agency demos showing brief-to-approved-campaign completion;
- 10 e-commerce pilots producing multiple ad variants from one product brief;
- 3 public case studies with customer permission and measurable turnaround time;
- weekly tutorial/demo clips showing the complete editor and export workflow;
- a referral reward funded from realized gross profit, not from unpriced credits.

Track lead source, demo-to-trial, trial-to-paid, time-to-first-export, paid conversion, churn, ARPA, CAC, payback period, support cost and gross profit after provider and payment costs.

## 8. Revenue scenarios (not forecasts)

At an illustrative blended subscription revenue of $35/month:

| Paying customers | Monthly recurring revenue |
|---:|---:|
| 50 | $1,750 |
| 100 | $3,500 |
| 250 | $8,750 |
| 500 | $17,500 |
| 1,000 | $35,000 |

MRR is not profit. Deduct provider usage, payment fees, infrastructure, support, refunds, taxes and customer acquisition. Do not scale acquisition if contribution margin is negative or payback is unacceptably long.

## 9. Release and approval boundaries

- This plan does not authorize a production deployment, migration, provider credential, paid provider call, paid infrastructure or payment activation.
- Continue using the dedicated isolated integration branch and the existing staging service only after an explicit branch/configuration review.
- Preserve the production Render service, production database, existing assets and customer data.
- Keep migrations 0019–0023 unapplied to the connected staging database until the dependency chain, backup/restore evidence and owner approval are complete.
- A green CI workflow is necessary but does not replace runtime acceptance, security review or commercial settlement evidence.

## 10. Definition of launch-ready

Executive Visuals is ready to charge customers only when a real user can complete a project end-to-end, understand the exact cost before paid work, receive a private validated export, and have the resulting customer charge and provider expense reconciled exactly once. The owner can inspect per-customer and per-model realized margin and pause unsafe workloads without deploying code.

