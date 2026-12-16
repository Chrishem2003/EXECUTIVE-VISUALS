# Executive Visuals — commercial launch and unit-economics plan
Date: 2026-12-16
Status: launch strategy; pricing is a proposal, not a live billing change.

## 1. Positioning

Sell Executive Visuals as a governed AI production studio, not as a cheaper model wrapper. The differentiator is one repeatable workflow from brief and creative direction through multi-model generation, storyboard, editing, team review, localization and delivery, with private assets, approvals, version history and cost visibility.

Primary initial customers:
1. Independent creators and social-media producers who need repeatable weekly output.
2. Small creative agencies managing multiple client brands and campaigns.
3. E-commerce and local businesses producing product ads, launch clips and social variants.
4. Larger studios only after security, billing, support and service-level controls are proven.

Lead with outcomes: "turn one campaign brief into a reviewed pack of platform-ready video and image assets", not a list of model names.

## 2. Proposed subscription ladder

Keep the existing proposed monthly price ladder for the first commercial experiment. Validate willingness to pay and contribution margin before changing prices.

| Plan | Proposed price | Target customer | Included value |
|---|---:|---|---|
| Free trial | $0, one-time credits | Evaluation | Small capped credit grant, watermarked/limited exports, one active generation |
| Starter Creator | $9/mo | Solo creator | Monthly credits, core image/video models, 1 workspace, standard queue |
| Professional | $29/mo | Active creator | Larger credit pool, faster queue, brand kit, more projects, commercial exports |
| Studio | $79/mo | Small studio | Shared workspace, seats, pooled credits, collaboration/review, higher concurrency |
| Agency | $199/mo | Multi-client agency | Multiple client workspaces, role controls, pooled credits, priority support, usage reporting |
| Enterprise | Custom | Larger teams | Contracted capacity, SSO, audit/export controls, negotiated support and API terms |

Current public price snapshot checked 16 December 2026: Higgsfield's October 2026 pricing guide lists Starter at $19/month, Plus at $59/month and Ultra from $129/month; Runway's official pricing page lists annual-billing equivalents of $12/month (Standard), $28/month (Pro) and $76/month (Max). The proposed Executive Visuals $9/$29/$79/$199 ladder therefore undercuts the first two Higgsfield individual tiers at entry and mid-level, while the $79 Studio tier is close to Runway Max. Treat this as a positioning hypothesis, not a reason to underprice: validate the actual generation volume and contribution margin per plan. Prices and offers change and may differ by billing term, tax and region. Recheck official pricing before publishing any comparison:
- Higgsfield: https://higgsfield.ai/blog/higgsfield-pricing-explained
- Runway: https://runway.com/pricing

Do not compete on the lowest price alone. Compete on workflow completion, client workspaces, approval, predictable costs, private assets and editing handoff.

## 3. Credits and variable-cost protection

Use a hybrid model: subscription for recurring workflow value plus metered credits for variable generation. Never promise unlimited paid generations on plans whose provider costs are variable.

For every model and operation, maintain a versioned rate card that records provider cost, currency, duration, resolution, modality, input/output usage, minimum charge, retry policy and effective date. Derive customer credits from measured provider cost and the plan's target contribution margin.

Price-floor formula:

`minimum net revenue = (provider cost + storage/egress + payment fee + variable support + retry allowance) / (1 - target contribution margin)`

Use at least three cost scenarios (p50, p90, p99) for each model/operation. Set plan credit allowances using conservative p90/p95 usage and keep a per-customer hard stop at the wallet balance and concurrency limits.

Required transaction sequence:
1. Quote exact model, operation, duration, resolution, input assets and maximum cost.
2. Show the customer the quote and required credits before submission.
3. On explicit approval, reserve credits and provider budget atomically.
4. Submit once using an idempotency key and durable job identity.
5. Verify the output, ownership, size, media type and SHA-256 before publication.
6. Settle from authoritative provider usage/invoice evidence; release unused reservation.
7. If usage is missing or ambiguous, hold for reconciliation instead of guessing.
8. Record provider cost, customer revenue, payment fees and storage cost against the customer, project, model and job.

No model should become sellable until its rate card, maximum-cost quote, reservation, settlement, failed-job behavior and refund/reconciliation tests pass.

## 4. Gross-margin operating targets

AI generation is cost-variable; subscription revenue alone is not proof of profit. Track gross margin by customer, plan, provider, model, feature and job. Use this formula:

`customer contribution = recognised net revenue - provider COGS - storage/egress - payment fees - other variable service cost`

Recommended launch guardrails:
- Target 55–60% contribution margin on blended paid usage as an initial floor; raise model-specific credit prices when p90/p99 costs breach it.
- Alert when an individual customer falls below 40% margin for a billing period; pause new paid generation if their approved wallet/budget ceiling is exhausted.
- No unpriced provider usage, hidden unlimited entitlements or automatic top-ups.
- Separate subscription revenue from prepaid credit-pack revenue and unused-credit liabilities.
- Reconcile provider invoices against job-level usage daily; review unexplained differences before month-end.
- Track failed generation and retry costs separately; do not silently pass provider retry waste to customers.
- Reprice or disable loss-making model/operation combinations rather than subsidising heavy users indefinitely.

Hybrid pricing and usage-linked monetization are recommended for AI products because inference costs vary materially with activity. Reference: Zuora, "The CFO's Guide to Monetizing AI" (30 June 2026), https://www.zuora.com/guides/ai-monetization-strategy/.

## 5. Acquisition and launch sequence

### Phase A — prove activation with a small cohort
- Recruit 10–20 creators, freelancers and agencies for a guided beta.
- Give each a specific use case: product ad, short-form campaign, multilingual promo or recurring weekly content pack.
- Measure time to first approved output, not sign-ups.
- Collect permissioned before/after examples, workflow feedback and willingness-to-pay evidence.
- Do not offer open-ended free generation; give a one-time trial credit budget with a hard cap.

### Phase B — product-led conversion
- Publish short demos showing the full brief → storyboard → generation → edit → export journey.
- Build landing pages for high-intent jobs: product ads, social video packs, brand campaigns, dubbing/localization and agency workflows.
- Offer reusable templates and a sample project users can inspect without triggering paid provider calls.
- Add a transparent cost estimator before the first paid approval.
- Send onboarding reminders when a project is started but no output is completed; use usage-based upgrade prompts only when the customer approaches a safe credit threshold.

### Phase C — repeatable channels
- Partner with video creators, marketing educators, small agencies and e-commerce consultants.
- Pilot an affiliate programme with tracked links and commission paid only on collected, non-refunded subscription revenue after the refund/chargeback window.
- Offer agency onboarding and client-workspace migration as a paid service once the workflow is stable.
- Build referral rewards around additional credits with strict per-account and per-period caps, not cash-like unlimited balances.

### Phase D — expansion
- Sell pooled credits, extra seats, branded client portals, API access and contracted capacity.
- Offer annual plans only after monthly retention and margin are stable.
- Introduce enterprise contracts only after audit, access controls, backup restore, incident response and support commitments are verified.

## 6. Weekly commercial dashboard

Review these numbers every week:
- New visitors, qualified sign-ups and activated workspaces.
- Time to first successful output and percentage completing a first project.
- Trial-to-paid conversion, checkout completion and payment success rate.
- MRR, net revenue, ARPA, plan mix, expansion and churn.
- Credits sold, credits consumed, unused-credit liability and top-up rate.
- Provider cost/revenue ratio and contribution margin by customer/model/operation.
- p50/p90/p99 cost per generation, failed-job rate and retry spend.
- Storage/egress cost per active customer.
- Support tickets, refund rate, disputes and time to resolution.
- CAC by channel and payback period.

Do not scale paid acquisition until customer-level contribution margin is positive and CAC payback is within the chosen cash-flow limit.

## 7. Release gate before public paid marketing

The following are release blockers, not optional polish:
- Canonical staging CI green on the exact candidate head.
- PostgreSQL production migration plan reviewed and rehearsed; no SQLite production cutover without verified backup and restore.
- Private object-storage upload/readback, tenant isolation and export authorization tests pass.
- Dedicated worker lifecycle, lease recovery, queue health and monitoring alerts verified.
- Billing provider webhooks, subscription state, credit grants, reversals, refunds and settlement reconciliation pass end-to-end tests.
- MFA, owner AAL2, tenant RLS, audit trail and private asset access verified.
- Provider-specific usage pricing and failed-generation settlement are supported by evidence.
- Customer terms, commercial-use rights, model restrictions, voice/likeness consent, privacy notice and support/refund process are published.
- Production rollout is separately approved after staging evidence; this plan itself authorizes no production changes or provider spending.

## 8. First 30 days after the release gate

Week 1: onboard 10 design partners; measure activation and first-output success.
Week 2: run paid pilot offers at the proposed $9/$29/$79 tiers; interview every paying customer.
Week 3: publish 5 permissioned case studies and 10 workflow demos; test creator/agency referrals.
Week 4: review margin distribution, churn signals and CAC; change credit allowances or rate cards before increasing ad spend.

Decision rule: expand marketing only when the median paid customer is contribution-positive, the p90 customer remains inside the risk budget, and provider invoice reconciliation is current.
