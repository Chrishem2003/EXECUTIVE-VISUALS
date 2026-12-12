# Competitive pricing and margin decision — 13 December 2026

**Purpose:** Refresh the launch economics against currently published competitor and Uganda payment-provider information. This is a decision record, not an activation of billing, pricing configuration, merchant accounts or provider generation.

## 1. Current public competitor pricing

Prices below are the USD prices displayed for US customers in the providers' public pricing pages on 13 December 2026. Regional prices, promotions, tax and checkout currency can differ. Recheck the live checkout before publishing any comparison.

### Runway

| Plan | Monthly billing | Annual-billing monthly equivalent | Included monthly credits |
|---|---:|---:|---:|
| Standard | $15 | $12 | 625 |
| Pro | $35 | $28 | 2,250 |
| Max | $95 | $76 | 9,500 |

Source: https://runway.com/pricing

Runway describes credit consumption by model and output settings. Its pricing page lists examples such as Gen-4.5 at 60 credits per five seconds and Aleph 2.0 at 140 credits per five seconds. This reinforces that plan price alone is not comparable: the included credit allowance and model-specific consumption must be compared together.

### Higgsfield

| Plan | Monthly billing | Annual-billing monthly equivalent | Monthly credits |
|---|---:|---:|---:|
| Starter | $19 | $19 | 270 |
| Plus | $59 | $35 | 1,200 |
| Ultra | $129 after first month | $59 | 3,000 |
| Ultra higher allowance | $250 after first month | $110 | 6,000 |
| Ultra higher allowance | $375 after first month | $150 | 9,000 |

Business pricing:
- Team: $60/seat monthly or $45/seat annual; 2–9 seats, 1,000 credits per seat monthly.
- Scale: $119.99/seat monthly or $80/seat annual; 5–15 seats, 2,500 credits per seat monthly.
- Enterprise: custom.

Source: https://higgsfield.ai/pricing.md (pricing page states last updated 12 December 2026).

Higgsfield's current pricing describes a large set of model-specific unlimited/free-generation promotions, but explicitly limits availability to its website and applies fair-use/dynamic speed controls. Do not imitate an unlimited offer without independently funded capacity, workload caps and a demonstrated margin.

## 2. Decision on Executive Visuals packaging

Retain the proposed list prices as testable hypotheses, not as final production pricing:

| Plan | Proposed price | Commercial role | Packaging recommendation |
|---|---:|---|---|
| Starter Creator | $9/month | Acquisition and trial-to-paid | Small, tightly capped allowance; no expensive model access by default |
| Professional | $29/month | Core solo-creator plan | Larger allowance, brand kit, editing, priority within controlled concurrency |
| Studio | $79/month | High-frequency creator/small studio | Shared projects, review and collaboration; credits still metered |
| Agency | $199/month | Client-service team | Client workspaces, roles, approvals, reporting and pooled credits |
| Enterprise | Custom | Larger organizations | Contracted capacity, security review, support and volume pricing |

The entry price is intentionally below the current Runway Standard annual equivalent ($12) and Higgsfield Starter ($19). Professional is close to Runway Pro annual ($28). Studio/Agency should compete on the production workflow, client delivery, permissions, reusable brand assets and cost transparency—not by promising the same credit quantity as competitors.

Important packaging change: do not treat Studio or Agency as unlimited seats. Publish included seat counts, per-seat overage, shared credit pool, role controls and maximum parallel jobs. Additional seats should have an explicit price so a growing agency does not consume margin invisibly.

## 3. Uganda collection-fee sensitivity

Flutterwave's published Uganda pricing page currently lists:
- Local cards: 4.8% per transaction.
- Local wallets/mobile money: 3%.
- Bank transfer payout: UGX 5,000.
- Mobile-money payout: UGX 1,000 below UGX 125,000; 1.2% at/above UGX 125,000.
- Published rates exclude VAT and other applicable local taxes.

Source: https://www.flutterwave.com/ug/pricing

At a 4.8% card collection fee, estimated net receipts before taxes, refunds, chargebacks and payout fees are:

| Subscription | Customer price | Net after 4.8% fee | 40% of net (maximum direct COGS at 60% contribution margin) |
|---|---:|---:|---:|
| Starter | $9 | $8.57 | $3.43 |
| Professional | $29 | $27.61 | $11.04 |
| Studio | $79 | $75.21 | $30.08 |
| Agency | $199 | $189.45 | $75.78 |

This 40% envelope is for provider usage plus allocated variable infrastructure/storage and an appropriate retry/refund reserve. It is not a spending allowance to grant blindly. Fixed payroll, support, marketing, taxes and general overhead still need to be covered by the remaining contribution.

The actual merchant account's fee schedule and settlement report take precedence over public list rates. Do not assume the displayed payment fee is the total cost.

Pesapal's Uganda business FAQ lists card/mobile-money/mobile-banking acceptance and says settlement may take up to 72 working hours. Merchant onboarding and signed agreement are required. Source: https://www.pesapal.com/ug/business/faqs. Confirm recurring-card enablement and the merchant's actual fees directly before choosing it for subscriptions.

## 4. Pricing and credit rules to implement

1. Maintain one provider-neutral credit ledger. Never maintain independent balances inside each provider adapter.
2. Quote exact model, operation, duration, resolution, outputs, rate-card version, currency and maximum provider exposure before submission.
3. Calculate the credit price from current provider cost plus retry reserve, infrastructure allocation, payment fee and target margin.
4. Require user approval for the quote; reserve credits before submission.
5. Enforce account, workspace, provider and global spend limits plus plan-specific concurrency.
6. Reconcile actual provider usage and invoice/receipt evidence before final settlement.
7. Refund only evidenced unused reservation; quarantine unknown or over-cap outcomes for owner review.
8. Separate monthly subscription allowances, purchased top-ups and promotional credits; disclose expiry and renewal rules.
9. Never advertise "unlimited" or silently substitute a more expensive model.
10. Show the estimated cost in both credits and currency before generation.

Target contribution margin should be measured by model, output profile and customer cohort, not just by subscription plan. A plan that looks profitable on average may be loss-making for a small number of heavy users.

## 5. First 30-day commercial experiment

### Week 1 — prove value, not scale
- Recruit 10 creators and 5 agencies for structured demos.
- Lead with one outcome: create, review and export a complete campaign from a single brief.
- Track whether users reach a first private export without staff intervention.
- Capture the most common failed step and time-to-first-export.

### Week 2 — paid design partners
- Convert 3–5 customers to a clearly bounded paid pilot.
- Use manually approved model allowlists and low per-account spend caps.
- Invoice or collect only through an approved merchant account and verified payment flow.
- Record actual provider cost and payment fee per customer.

### Week 3 — measure repeat usage
- Measure weekly active projects, repeat exports, paid conversion, credit top-up rate, refunds, support minutes and gross margin by model.
- Interview every pilot customer who does not return.
- Fix the top three blockers in the real workflow.

### Week 4 — decide whether to scale
- Scale acquisition only if customers complete exports repeatedly and each workload has positive contribution margin.
- Test referral rewards against realized gross profit.
- Run small creator-demo and agency-outreach experiments before broad paid ads.
- Stop any model/plan combination that breaches its margin floor.

## 6. Commercial dashboard requirements

Owner dashboard should expose:
- MRR, ARR run-rate, paid customers, plan mix, ARPA and churn.
- New leads, demo-to-trial, trial-to-paid, CAC and CAC payback.
- Provider cost, payment fees, refunds, infrastructure allocation and realized gross profit.
- Margin by customer, provider, model, resolution and generation duration.
- Reserved vs settled credits, outstanding provider tasks and reconciliation exceptions.
- Spend caps, paused providers, retry anomalies and over-budget jobs.

A dashboard must read from the financial ledger and authoritative provider/payment evidence. Do not calculate profit from estimated credits alone.

## 7. Launch decision

Do not publicly promise a model/credit allowance until the actual provider rate card and maximum supported workload have been load-tested against the target margin. The first launch should be a controlled paid beta, not an unrestricted public rollout.

This document does not authorize:
- production deployment or database migration;
- payment or merchant-account activation;
- provider credentials or live generation;
- paid infrastructure or subscription purchase;
- changes to production resources.

Continue integration-only work until exact-head CI, isolated runtime acceptance, tenant/storage verification and owner-approved payment/provider tests pass.
