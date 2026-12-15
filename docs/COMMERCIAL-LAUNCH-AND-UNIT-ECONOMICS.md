# Commercial launch and unit-economics guardrails

**Status: internal launch plan; not a public price list or launch approval.**  
**Last reviewed: 14 December 2026.**  
**Release target: staging-first pilot, followed by a gated paid launch.**

## Executive decision

Position Executive Visuals as a connected creative-production workspace for creators, studios and agencies: brief → storyboard → approved generation → timeline finishing → review → client delivery.

Do not compete on unlimited generations. Compete on completed campaign outcomes, predictable production workflows, multi-model choice, client collaboration and auditable costs.

The existing public marketing page deliberately presents Creator, Studio and Agency pilot packages without publishing final prices or credit allowances. Keep that policy until provider costs, merchant acceptance, subscription entitlements, persistent storage and the complete customer journey have passed acceptance.

## Product and revenue model

1. **Subscription access:** recurring workspace plans with clearly defined seats, roles, projects, storage, concurrency, support and monthly platform credits.
2. **Prepaid credit packs:** customer-paid top-ups, separate from subscription allowances, with immutable ledger entries and idempotent settlement.
3. **Agency workspaces:** pooled project budgets, per-member spend caps, approval roles and client-facing delivery.
4. **Enterprise contracts:** negotiated seat/credit volume, access controls, service commitments and onboarding. Do not promise compliance certifications or dedicated capacity until actually delivered.
5. **Optional services:** campaign setup, brand-kit onboarding and production support, priced separately from automated generation.

## Proposed pricing hypotheses

These are planning hypotheses only; do not publish or activate them as live checkout products until finance/product approval.

| Tier | Monthly hypothesis | Intended buyer | Commercial boundary |
|---|---:|---|---|
| Starter Creator | USD 9 | Individual creator | Small project allowance; metered generation |
| Professional Creator | USD 29 | Frequent creator | More projects and higher workflow capacity |
| Studio | USD 79 | Small production team | Shared projects, seats and review |
| Agency | USD 199 | Client-service agency | Client workspaces, pooled budget and team controls |
| Enterprise | Custom | Larger organization | Negotiated seats, controls and support |

A tier price is not a credit allowance. Set included credits only from reconciled invoice-backed provider cost, payment fees, refund/support reserves, infrastructure allocation and an approved contribution-margin target. The subscription allowance simulator must remain scenario-only until its sample is complete and the evidence is approved.

## Unit-economics rules

Track each paid account and each generation separately.

- **Net subscription revenue** = collected subscription amount less tax collected on behalf of authorities, refunds/chargebacks and payment processing fees.
- **Variable delivery cost** = invoice-backed provider charges + storage/egress + variable rendering/worker cost + usage-linked third-party services.
- **Contribution** = net revenue − variable delivery cost − allocated support and acquisition cost.
- **Contribution margin** = contribution ÷ net revenue.
- **Customer acquisition cost (CAC)** = attributable sales and marketing spend ÷ new paying customers.
- **CAC payback months** = CAC ÷ monthly contribution per customer. Do not scale paid acquisition while payback is unknown or negative.

Operational controls:
- Quote customer credits on the server using the exact provider, model, operation, duration, resolution and current rate-card version.
- Reserve customer credits before dispatch; settle only against verified provider receipts.
- Actual settlement must never exceed the approved reservation. Require a new customer approval for an overrun.
- Reconcile provider invoices to usage events and customer-credit reservations; estimates are not actual costs.
- Track failed, cancelled, retried and partially completed jobs so provider charges and customer refunds are treated correctly.
- Set per-plan concurrency, storage, seat and monthly spend ceilings. Avoid unlimited generation.
- Review contribution margin by plan, model, duration, customer cohort and campaign type every week.

## Pilot go-to-market: first 90 days

### Days 1–14: readiness and proof
- Complete persistent application database and media-storage acceptance.
- Prove backup restore, tenant isolation, private asset readback and worker recovery.
- Complete one end-to-end campaign from account creation through paid/sandbox subscription, generation, edit, export and private download.
- Validate Paddle and Pesapal sandbox credentials, prices, webhook/IPN registration and replay handling.
- Recruit 5 design-partner agencies for supervised pilot workflows. Do not promise generation models that are not enabled and verified.

### Days 15–30: paid pilot
- Offer a bounded pilot package with explicit deliverables, generation budget, revision limit and turnaround expectations.
- Onboard agencies personally; capture baseline production time and spend.
- Invoice or charge only through approved, tested payment flows.
- Record every provider cost and support hour against the customer and campaign.
- Collect permissioned case-study evidence; never publish customer assets without written approval.

### Days 31–60: repeatability
- Convert successful pilots to monthly plans.
- Publish one case study showing measured workflow time/cost, with assumptions and sample size.
- Build referral incentives only after contribution margin remains positive after the incentive.
- Test one narrow acquisition channel at a time: targeted agency outreach, creator demonstrations, partner referrals or paid search.
- Measure qualified lead → demo → pilot → paid conversion, churn, expansion and CAC.

### Days 61–90: scale only what works
- Expand the best-converting segment and acquisition channel.
- Add agency seats and prepaid credit packs only after billing and ledger reconciliation pass.
- Review pricing and allowances against actual invoice-backed model costs.
- Scale ad spend only when cohort contribution is positive and CAC payback is acceptable.
- Keep a weekly release and incident review; freeze new model integrations when reliability or margin regresses.

## Current release gates — 14 December 2026

| Gate | Evidence | Status |
|---|---|---|
| Canonical staging deployment | Batch 277 commit 65b589ea0a4e329f27b83522f6b00aa0fdd7f837 live | Passed |
| API liveness | Staging /api/health HTTP 200 | Passed |
| Deployment readiness | Staging /api/ready HTTP 503 | Blocked |
| Durable application database | Runtime still reports SQLite | Blocked |
| Durable media | Runtime reports local disk; data directory unverified | Blocked |
| Billing activation | Billing disabled in staging | Blocked |
| Cloud video worker | Disabled in staging | Blocked |
| Payment merchant acceptance | Sandbox/live provider verification outstanding | Not accepted |
| Full paid customer journey | Not yet demonstrated end-to-end | Not accepted |

The immediate technical blocker is verified durable persistence: the live readiness check requires an operator-confirmed persistent volume containing the database and media directories. The existing staging service is Render Free. Do not add a paid disk, upgrade a service, apply a hosted migration, copy production data or change production settings without an explicit cost/scope review and approval.

## Competitive positioning

Competitors increasingly sell credit-metered generation, tiered model access and team plans with pooled credits and spend controls. Executive Visuals should adopt the proven economic safeguards, not imitate unlimited claims:

- Runway official pricing: https://runway.com/pricing
- Runway plan guidance: https://help.runwayml.com/hc/en-us/articles/21664961171475-Which-plan-is-right-for-me
- Higgsfield plan mechanics: https://higgsfield.ai/creator-hub/help-center/plans/how-do-higgsfield-plans-work
- Higgsfield business plans: https://higgsfield.ai/creator-hub/help-center/business/team-and-business-higgsfield

## Release policy

- Keep the public marketing copy honest: pilot availability, final prices, credit allowances and payment options remain under validation.
- Do not turn on billing, generation providers, local uploads or customer-facing credit allowances until the corresponding end-to-end acceptance passes.
- Do not merge divergent PR stacks wholesale. Selectively replay useful changes onto the canonical staging baseline, run exact-head CI and deploy staging only.
- Production, existing customer data, secrets, databases, payment configuration and paid infrastructure remain unchanged without explicit approval.

## Uganda-first payment acceptance

Pesapal's official Uganda online-payments pages currently advertise Visa/Mastercard and mobile money, including MTN MoMo and Airtel Money, and acceptance in UGX and USD. Its payments-page information describes settlement to a local bank account in two business days. This makes Pesapal a practical candidate for a Uganda-first pilot and manual/one-off campaign invoices.

- Official Uganda online payments: https://www.pesapal.com/ug/business/online
- Official Uganda product overview: https://www.pesapal.com/ug
- Official payment-page and settlement details: https://www.pesapal.com/ug/business/online/payments-page

Do not infer that recurring SaaS subscriptions, automatic renewals, refunds or every webhook/IPN scenario are enabled for this merchant account from those marketing pages. Confirm the account's approved merchant profile, API credentials, supported recurring-payment contract, callback signature verification, transaction-status polling, refund path, currency settlement and reconciliation in Pesapal's current technical documentation and sandbox before activating checkout. Keep subscription renewal disabled until those tests pass. Preserve Paddle as a separate merchant-of-record option only after its Uganda merchant onboarding and payout eligibility are confirmed directly with Paddle for this business.

For the initial pilot, prefer a supervised invoice/payment-link flow if automated recurring billing is not yet accepted. Reconcile every payment to a unique customer/order ID before granting subscription access or credits.
