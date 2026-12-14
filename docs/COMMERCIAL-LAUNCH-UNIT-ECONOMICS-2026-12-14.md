# Executive Visuals — commercial launch and unit-economics plan

**Planning date:** 14 December 2026  
**Status:** Proposed launch policy; not a billing, price, or provider configuration change. Validate against live provider invoices and the current Paddle/Pesapal acceptance state before launch.

## 1. Positioning: sell a finished creative workflow, not a model directory

Position Executive Visuals as a production workspace for creators, marketing teams and agencies:

- Brief, script and storyboard planning.
- Multi-provider image/video generation with cost and duration previews.
- Timeline editing, audio, captions, localization and export.
- Private asset library, review, approvals, revisions and collaboration.
- Project-level budgets, auditable credit usage and commercial delivery.

The commercial advantage is the workflow from brief to approved deliverable. A list of model names is easy to copy; reliable delivery, team review, reusable brand assets and predictable costs are harder to replace.

Initial target segments:
1. Small creative and social-media agencies serving several businesses.
2. E-commerce brands producing repeat product ads and campaign variations.
3. Real-estate, hospitality and local-service marketers needing frequent short videos.
4. Independent creators who need multi-model generation plus editing in one workspace.

Start with a narrow set of repeatable use cases and publish real customer outcomes before broad paid acquisition.

## 2. Public pricing anchors and provider-cost reality

Runway's public developer pricing currently lists, among other rates:
- Seedance 2.5: $0.30/second at 720p, $0.68/second at 1080p and $1.10/second at 4K.
- Kling 4.0: $0.157/second at 720p and $0.235/second at 1080p.
- Runway Dev credits are priced at $0.01 each.

At those rates, a five-second output costs approximately:
- Seedance 2.5 720p: $1.50.
- Seedance 2.5 1080p: $3.40.
- Kling 4.0 720p: $0.785.
- Seedance 2.5 4K: $5.50.

These are provider list-price examples, not Executive Visuals' contracted costs. Confirm the exact provider, model, resolution, audio, reference-video and input-video charges at quote time. The Runway documentation also makes clear that generations can be billable even when a creator discards the take; budget for retakes, not just the final clip.

Sources (checked 14 December 2026):
- https://dev.runway.com/pricing
- https://dev.runwayml.com/learn/ai-video-api-pricing
- https://runway.com/pricing

## 3. Pricing architecture

Keep the existing proposed subscription ladder as the starting point; validate final included allowances using actual usage data:

| Plan | Monthly price | Primary buyer | Product entitlement |
|---|---:|---|---|
| Starter Creator | $9 | Solo creator | One workspace, core planning/editing, limited low-cost preview allowance |
| Professional | $29 | Active creator or marketer | Higher monthly preview allowance, commercial workflow, priority queue |
| Studio | $79 | Small team | Up to five seats, shared projects, brand kits, review and collaboration |
| Agency | $199 | Multi-client agency | Up to fifteen seats, client workspaces, team controls, higher concurrency |
| Enterprise | Custom | Larger organizations | SSO/advanced governance, negotiated volume, API and service terms |

Separate the subscription from variable generation spend:

- Subscription pays for workspace access, collaboration, planning, project history, review and support level.
- Model usage is quoted separately in credits before submission.
- Premium/high-cost models, 1080p/4K, long clips, video references, upscaling and repeated takes consume more credits.
- Purchased top-ups are separate from recurring subscription allowances.
- Do not advertise unlimited premium generation.

A starting allowance rule is to cap the provider-cost budget embedded in each subscription at approximately 25–30% of its monthly price. That leaves room for payment fees, storage, compute, support and platform margin. Treat this as a launch hypothesis, not a permanent entitlement: adjust after observing actual customer cohorts.

## 4. Unit economics and credit formula

For each request, calculate expected direct cost from:

1. Provider charge for the exact model and settings.
2. Input/reference media charges.
3. Expected retry/retake exposure.
4. Storage, transcoding, render compute and egress.
5. Payment processing, FX and refund/chargeback reserve.
6. A measured support/operations allocation where appropriate.

Use:

`retail price = expected direct cost / (1 - target gross margin)`

A 60% gross-margin target therefore requires retail price of at least 2.5 times expected direct cost. For example, a five-second Seedance 2.5 720p generation at a $1.50 provider cost needs a $3.75 retail price at 60% gross margin before any uncounted costs. Three billable takes cost $4.50 in provider fees and need at least $11.25 in retail usage at that same margin.

The existing customer-credit quote policy should remain the enforcement point. Before launch, review whether its current 30% target margin is sufficient after all non-provider variable costs. Do not silently lower margins to make a plan look more generous.

Required billing behavior:
- Quote from verified, current model prices and the exact request envelope.
- Reserve credits atomically before any provider submission.
- Do not submit if price evidence is missing, stale, ambiguous or over the customer's budget.
- Settle against measured provider actuals and private evidence.
- Release unused reservation on verified no-submission; refund/reconcile provider failures according to provider receipts.
- Prevent duplicate webhook grants, duplicate settlement and concurrent overspend.
- Attribute cost, revenue and margin by customer, project, provider, model and generation.

If a provider changes rates or actual costs cannot be reconciled, disable that model until its pricing contract is updated and verified.

## 5. Cost controls that protect profit

- Default new users to lower-cost preview settings; show the higher-resolution price before upgrading.
- Add project, user and workspace monthly spend limits with owner/admin controls.
- Use concurrency and queue priority as paid entitlements, not unlimited throughput.
- Require explicit approval for expensive generations, 4K, long-duration jobs and high-cost reference workflows.
- Keep generation retries visible and billable only according to measured provider outcomes and the displayed quote.
- Use private storage lifecycle rules and bounded retention for abandoned temporary uploads.
- Track gross margin by model; suspend negative-margin models automatically or by operator action.
- Do not launch a provider until credential, consent, cost, output-ingestion and settlement acceptance tests pass.

## 6. Go-to-market: first 90 days

### Days 1–14: launch readiness
- Complete end-to-end staging acceptance for login/MFA, private upload/download, generation, cancellation, credit reservation/settlement, subscription checkout, webhooks and export.
- Verify Paddle and Pesapal checkout, renewal, cancellation, refunds and webhook replay in their respective sandboxes.
- Publish one clear pricing page with a live cost-preview explanation and a truthful feature availability matrix.
- Prepare 8–12 polished demo projects: product ad, restaurant promo, real-estate walkthrough, social campaign, multilingual ad and a storyboard-to-timeline edit.
- Recruit 10 design partners; do not promise disabled providers or unfinished features.

### Days 15–30: paid pilot
- Convert the design partners into paid pilot customers.
- Offer guided onboarding and a limited founding-customer rate for a defined period, not permanent unlimited usage.
- Collect before/after production time, cost per approved deliverable, number of revisions and customer willingness to pay.
- Ask for permission to publish case studies and sample outputs.

### Days 31–60: repeatable acquisition
- Directly approach 5–10 small agencies each weekday with a personalized demo using their industry.
- Publish two practical tutorials per week showing a complete workflow, not just a model demonstration.
- Build landing pages for high-intent searches such as AI video ads for e-commerce, real-estate video creation and agency video production workflows.
- Introduce a referral reward as service credits only after fraud controls and unit economics are verified.
- Test a small paid campaign only after organic outreach produces repeatable conversions.

### Days 61–90: scale what retains customers
- Expand the best-performing segment and stop campaigns with weak paid conversion or poor retention.
- Add agency onboarding, reusable brand kits, client review links and repeat-campaign templates.
- Negotiate provider volume pricing only after real usage volume justifies it.
- Offer annual subscriptions only after monthly retention and support costs are understood.

## 7. Launch metrics and decision gates

Review weekly:

| Metric | Initial operating target |
|---|---:|
| Gross margin on metered usage | 55–65% target after all variable costs |
| Subscription provider-cost allowance | No more than 25–30% of subscription revenue |
| LTV / CAC | At least 3x before scaling paid acquisition |
| CAC payback | Under 3 months |
| Paid conversion | Measure by segment and acquisition channel; do not set vanity targets |
| First-value activation | A new customer completes and exports one approved deliverable |
| Repeat usage | Track weekly active paid workspaces and second-month retention |
| Billing integrity | Zero duplicate grants, duplicate settlements or unpriced provider submissions |
| Provider economics | Positive contribution margin per enabled model |

Do not scale marketing spend if:
- Actual provider cost is unknown or cannot be reconciled.
- Payment webhook replay can grant credits twice.
- Private customer media can be accessed across tenants.
- A model routinely produces negative contribution margin.
- Customer support and refunds erase the margin on the entry tier.

## 8. Launch recommendation

Launch with a small, clearly supported model set and the end-to-end creative workflow. Keep the $9 entry tier useful but intentionally limited; make Professional and Studio the core offers; make Agency the primary high-value target. Earn recurring revenue from the workspace and team workflow, then earn additional revenue from transparent usage-based credits and add-ons.

Do not compete on the largest number of models or on unlimited generations. Compete on the cost and time to produce an approved, publishable campaign—with predictable pricing, reliable delivery and strong team workflows.

This document is a commercial proposal. It does not authorize production deployment, live provider spending, pricing changes, migrations or paid infrastructure.
