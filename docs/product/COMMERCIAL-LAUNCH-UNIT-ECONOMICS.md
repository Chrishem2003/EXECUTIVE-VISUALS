# Executive Visuals — commercial launch and unit-economics plan

**Status:** launch strategy; not a public price change or checkout authorization.  
**Prepared:** 2026-12-13  
**Scope:** product positioning, pricing hypotheses, contribution-margin controls, beta and go-to-market.

## 1. Positioning: sell a finished production workflow, not access to model buttons

The market already offers low-cost access to individual image/video models. Executive Visuals should differentiate through one connected production system:

1. Brief and creative direction.
2. Storyboards, shot planning and reusable brand/project context.
3. Governed model selection and cost quotes before provider submission.
4. Image/video/audio generation with durable job history and private assets.
5. Timeline editing, finishing, captions, voice and localization.
6. Brand graphics and campaign-format exports.
7. Team review, approvals, reusable assets and delivery.

The customer promise is: **plan, produce, revise and deliver a complete branded campaign in one workspace**, with predictable spend and traceable assets. Do not market provider capabilities as live until the exact provider, model, region, credentials, consent and settlement path have passed acceptance.

## 2. Competitive price reference (checked 2026-12-13)

These are public list-price observations, not a direct feature-equivalence comparison:

| Competitor | Public plan examples | Commercial lesson |
|---|---|---|
| Runway | Standard: $15 monthly or $12/month billed annually; Pro: $35 monthly or $28 annual; Max: $95 monthly or $76 annual. Credit allowances and generation-equivalent seconds vary by model. | A clear subscription ladder is paired with model-specific credit consumption, top-ups, and storage/concurrency differences. |
| Higgsfield | Its current pricing page advertises Basic from $9/month billed yearly, Plus from $29/month billed yearly and Ultra from $59/month billed yearly. Its October 2026 pricing explainer lists higher month-to-month list prices ($19, $59 and from $129 respectively), plus Team/Scale per-seat plans. | Compare annual and monthly prices separately. Model access, credit allowance, concurrency and team controls are part of the value proposition. |

Sources:
- Runway official pricing: https://runway.com/pricing
- Higgsfield official pricing: https://higgsfield.ai/ai-video
- Higgsfield pricing explainer (24 October 2026): https://higgsfield.ai/blog/higgsfield-pricing-explained

Prices and promotions change. Recheck the live pages before publishing comparisons or price claims.

## 3. Executive Visuals pricing hypotheses

The existing database migration seeds these as **private draft hypotheses**, not publicly purchasable plans:

| Proposed tier | Monthly hypothesis | Intended buyer | Value boundary |
|---|---:|---|---|
| Starter Creator | $9 | Solo creator testing repeatable production | Small project allowance, limited concurrency, low-cost models and tightly capped credits |
| Professional Creator | $29 | Consistent creator / freelancer | More projects, broader model choice, timeline and brand workflow |
| Studio | $79 | Small production team | Shared workspace, seats, approvals, higher concurrency and campaign reuse |
| Agency | $199 | Agency / marketing team | Multiple client workspaces, team controls, higher limits, reporting and client delivery |
| Enterprise | Custom | Larger organizations | Contracted seats, governance, support, security and negotiated usage |

**Do not publish included-credit quantities yet.** A plan price does not establish a safe credit allowance. Credit grants must be enabled only after current provider rate cards, payment fees, retry reserves, storage/egress costs, refund behavior and observed usage have been validated.

Annual plans can be introduced after monthly retention and usage distributions are measured. Offer an annual discount only when cash-flow and churn benefits outweigh the discount.

## 4. Unit economics: protect contribution margin per job and per customer

For every generation and workflow, calculate:

`Net contribution = net collected revenue - provider actual cost - payment fees - storage/egress - retry/refund cost - variable moderation and delivery cost`

`Contribution margin = net contribution / net collected revenue`

Required controls:

- Quote from a current, source-attributed provider rate card before approval.
- Reserve customer credits atomically at approval; do not let concurrent jobs overspend.
- Record provider operation idempotency and immutable price/rate-card snapshots before submission.
- Settle from verified provider receipts/usage, never from a client-supplied cost.
- Release unused reservations only with verified no-charge evidence.
- Put ambiguous provider outcomes into reconciliation; never blindly resubmit.
- Track realized margin by customer, plan, provider, model, resolution, duration, operation and country/currency.
- Alert on negative contribution, rate-card staleness, unusual retry rates, refunds, storage growth and top-up anomalies.
- Keep model routing recommendation-only until quality and actual-cost evidence justify an automatic choice.

Initial operating target: test a 55–60% contribution margin on variable production revenue, then tune by model and customer segment. Do not force every model to the same margin: expensive premium models may need a higher credit price, lower included allowance or a separately approved add-on.

## 5. Credits and add-ons

- Treat credits as a usage unit, not a promise of a fixed number of videos. The same model can have different costs by seconds, resolution, mode, reference inputs and output count.
- Quote the expected credit range before a customer approves a paid run; disclose when a provider estimate is unavailable.
- Keep unused purchased top-up credits separate from expiring subscription allowances, with explicit expiry/rollover terms.
- Offer top-ups only after the subscription and credit wallet settlement path is proven end to end.
- Consider add-ons for premium model packs, extra storage/egress, additional seats, localization minutes, priority queue and white-label delivery.
- Never advertise “unlimited” generation unless the eligible model set, fair-use cap, concurrency and unit economics are explicit.

## 6. Go-to-market sequence

### Phase A — controlled beta
Recruit 10–20 creators, small agencies and local businesses. Use real paid or explicitly capped trial workflows. Focus on three repeatable outcomes:
- Product advertisement pack (brief → image/video → branded formats).
- Social campaign pack (storyboard → multiple aspect ratios → captions → delivery).
- Multilingual product or training video (source asset → translation/dubbing → review → export), only after provider consent and settlement gates pass.

Measure activation, time-to-first-export, first-week repeat use, jobs per customer, quote-to-approval conversion, successful export rate, refund rate, support time and realized contribution margin.

### Phase B — paid launch
- Publish the plans only after credit allowances and checkout entitlements are approved.
- Verify Paddle checkout, subscription lifecycle webhooks, cancellation, refunds, invoices and duplicate-event replay.
- Verify Pesapal UGX checkout and settlement separately; do not assume a USD quote can be silently converted to UGX.
- Make billing, usage, credits, failed jobs and receipts understandable in the customer dashboard.
- Start with a small number of documented workflows and clearly label gated providers.

### Phase C — acquisition and retention
- Publish short case studies showing time saved and finished campaign outcomes, with customer permission.
- Offer a limited creator referral credit only after anti-abuse controls and unit economics are proven.
- Build agency onboarding around reusable brand kits, client workspaces, approval history and campaign exports.
- Measure CAC payback and cohort contribution margin before scaling paid advertising.
- Prioritize retention: saved brand kits, reusable storyboards, team review and campaign history should make each next project easier.

## 7. Illustrative revenue arithmetic (not a forecast)

At the proposed monthly prices, a hypothetical mix of 50 Starter, 30 Professional, 15 Studio and 5 Agency accounts yields:

`50×$9 + 30×$29 + 15×$79 + 5×$199 = $3,500 MRR`

That is gross subscription revenue before taxes, discounts, payment fees, refunds, provider usage, storage, support, infrastructure and acquisition cost. It is **not profit**. The dashboard should show revenue and realized contribution separately.

## 8. Release gates before marketing claims or public checkout

- [ ] Public plan catalogue has approved prices, currencies, entitlements and credit allowances.
- [ ] Credit quotes use current provider rate cards and a reviewed margin policy.
- [ ] Concurrent credit reservations, settlement, verified releases and refunds pass integration tests.
- [ ] Paddle subscription and webhook replay lifecycle passes staging acceptance.
- [ ] Pesapal UGX checkout, settlement and refund lifecycle passes staging acceptance.
- [ ] Private media upload/download round-trip and tenant isolation pass on the canonical staging bucket.
- [ ] Dedicated worker liveness, retries, provider reconciliation and alerting are proven.
- [ ] Backup restore rehearsal and recovery-point evidence are complete.
- [ ] MFA/owner controls and customer authorization are verified.
- [ ] Marketing pages accurately distinguish available, gated and planned provider capabilities.
- [ ] Production release is separately reviewed and explicitly approved.

## 9. Safety and implementation boundary

This document does not publish the draft plans, grant credits, create payment products, change provider credentials, deploy workers, apply hosted migrations, change Render/Cloudflare settings or authorize production deployment. Use the isolated staging environment for verification; preserve production and existing resources.
