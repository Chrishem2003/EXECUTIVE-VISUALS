# Commercial launch plan — Executive Visuals

**Status:** commercial hypothesis and operating plan; not a public price commitment.  
**Prepared:** 12 December 2026  
**Release dependency:** all paid generation and checkout remain disabled until the acceptance gates in [issue #953](https://github.com/Chrishem2003/EXECUTIVE-VISUALS/issues/953) pass.

## 1. Positioning

Sell Executive Visuals as a **creative operations system for agencies and growing brands**, not as a commodity model picker.

The paid outcome is a repeatable campaign workflow:

1. Capture a product or campaign brief.
2. Build an approved creative direction, storyboard and shot list.
3. Keep brand assets, characters, references and revisions together.
4. Route approved shots to a verified model/provider.
5. Edit, review and approve the timeline.
6. Export and deliver client-ready campaign assets.
7. Show the customer what was spent and what was delivered.

The first wedge should be small agencies and in-house marketing teams that repeatedly produce social ads, product explainers and campaign variations. Avoid promising every provider or every advertised capability until it has passed live acceptance.

## 2. Packaging hypothesis

Test these monthly list-price hypotheses with a small number of design partners. They are not yet validated or approved for public checkout.

| Plan | Hypothesis | Intended customer | Packaging guardrail |
|---|---:|---|---|
| Starter Creator | $9/month | Occasional individual creator | Small starter allowance; no expensive video by default |
| Professional | $29/month | Freelancer / regular creator | Metered credits; one primary workspace |
| Studio | $79/month | Small production team | Shared workspace, collaboration and pooled credits |
| Agency | $199/month | Small agency | Client projects, review/approval and shared usage controls |
| Enterprise | Custom | Larger organizations | Contracted limits, roles, support and security requirements |

Do not promise unlimited generation. Do not publish included credit quantities until model-specific costs and failure/retry behavior are measured. Purchased credit packs should be non-promotional, clearly priced, and subject to transparent expiry/refund rules.

## 3. Unit economics and spend controls

Calculate cost for every billable operation using the actual provider quote or recorded provider charge. The unit must include:

- provider/model, operation, duration, resolution and output count;
- retries, provider-side failed-but-billable attempts and polling;
- render/encode compute, temporary files and storage;
- download/egress and retention;
- payment processing, refunds and chargebacks where measuring contribution margin;
- support or manual production labor for managed-service packages.

Use this pricing floor:

`customer price per operation >= fully-loaded variable cost / (1 - target contribution margin)`

For a 60% initial contribution-margin target, variable cost must not exceed 40% of net collected revenue. This is a target for validation, not a guarantee. Measure margin by customer, plan, provider, model, operation and project; do not average away loss-making models.

### Required billing lifecycle

1. Estimate cost before dispatch; reject unknown or unbounded cost.
2. Reserve customer credits atomically against the job idempotency key.
3. Enforce per-job, daily and workspace spend limits.
4. Dispatch only after entitlement, approval and balance checks.
5. Record provider request IDs and actual billable usage.
6. Settle actual cost once; release unused reservation.
7. On provider failure, distinguish non-billable from billable failure using provider evidence.
8. Reconcile webhooks idempotently and make the ledger auditable.
9. Alert and pause a model automatically if measured margin breaches its floor.

The credit ledger must be authoritative and durable. Do not accept a UI balance or a local SQLite counter as proof of funds.

## 4. Competitor lesson

Runway's official Team page currently emphasizes shared projects and brand context, frame-accurate collaboration, shared skills/connectors, pooled credits, per-seat credit additions and business controls. Its page lists Team at $69 per seat monthly or $55 per seat on annual billing. Its pricing page makes model-specific credit consumption explicit.

Sources checked 12 December 2026:
- https://runway.com/team-plan
- https://runway.com/pricing

The implication is not to copy a competitor's credit ratios. Compete on a connected brief-to-delivery workflow, client collaboration, predictable spend and campaign-level economics. Keep all competitor price comparisons dated because they change.

## 5. Go-to-market sequence

### Phase A — design partners (before public checkout)

- Recruit 5–10 agencies or marketing teams for structured interviews and supervised pilots.
- Choose one repeatable use case, such as a product launch pack or monthly social-ad pack.
- Measure time from brief to approved export, usable-output rate, revisions, cost per approved asset and customer willingness to pay.
- Use manual spend approval and strict caps while provider and billing acceptance is completed.
- Collect permission before using customer work as a public case study.

### Phase B — paid pilot

- Sell a fixed-scope campaign package with a clearly stated number of deliverables and revision rounds.
- Charge a setup/project fee plus metered generation; do not sell unlimited AI usage.
- Report delivery, revisions, turnaround and actual cost to the customer.
- Convert repeat buyers to Studio or Agency subscriptions only after their usage pattern supports the economics.

### Phase C — self-serve subscription

- Publish a live feature matrix showing only accepted capabilities.
- Offer a low-risk onboarding project with a hard spending cap.
- Add in-product upgrade prompts at workflow limits, not before the user sees value.
- Offer top-up credits with a pre-purchase cost estimate.
- Build referral partnerships with video editors, creative agencies and marketing consultants.

### Phase D — scale

Scale paid acquisition only after cohorts show positive contribution margin and repeat usage. Track channel-level CAC and payback; stop campaigns that acquire customers whose provider usage exceeds their net revenue.

## 6. Metrics required before scaling

| Metric | Why it matters |
|---|---|
| MRR and net revenue retention | Subscription health and expansion |
| Paid activation rate | Whether onboarding produces value |
| Brief-to-first-approved-export time | Core customer outcome |
| Usable-output rate and revisions per asset | Generation quality and rework |
| Provider cost per approved deliverable | True production economics |
| Contribution margin by model and plan | Prevents loss-making usage |
| Refund, chargeback and failed-job rates | Billing reliability |
| CAC, payback period and churn | Acquisition sustainability |
| Agency seat expansion and repeat campaigns | Best initial expansion path |

## 7. Launch gates

Public checkout and paid generation stay off until all are evidenced on the canonical staging environment:

- One authoritative durable workflow lifecycle; no SQLite dual-write or split executor.
- Worker heartbeat, lease fencing, cancellation, retries, duplicate delivery and crash recovery.
- Private media upload/readback, tenant-negative tests, authorization and output publication.
- Provider allowlist, verified source integrity, model-specific cost estimates and provider settlement.
- Atomic credit reservation/settlement/release/refund and idempotent payment webhooks.
- Complete browser journey: signup → entitlement → brief → storyboard → generation → timeline → review → export → private delivery.
- Backup/restore, monitoring, audit trail, support/refund process and terms/privacy review.

**Release rule:** a passing CI workflow or a merged feature PR is not proof of hosted acceptance. Keep the feature disabled until its real staging journey passes.

## 8. Decision rule

The next release is commercially ready only when at least one repeatable customer workflow has been completed end-to-end, its direct costs are measured, the customer can pay and receive the deliverable, and the observed contribution margin is positive. Expand the catalogue only after that workflow is reliable.


## 9. Competitor pricing snapshot — official Runway sources checked 12 December 2026

Runway's official individual pricing page displays annual-billing monthly equivalents of Standard $12 (625 credits/month), Pro $28 (2,250 credits/month), and Max $76 (9,500 credits/month). Its official Team announcement lists $69 per seat monthly or $55 per seat billed annually for 2–9 seats, with 6,900 credits per seat added to one shared monthly pool. Treat these as dated benchmarks, not a direct price-matching target; confirm the current checkout price and tax treatment before any public comparison.

Official references:
- https://runway.com/pricing
- https://runway.com/news/company-news/introducing-team-plan
- https://help.runwayml.com/hc/en-us/articles/15124877443219-How-do-credits-work

### Commercial implication

Runway's public offer demonstrates that customers understand a transparent credit meter, top-ups, shared team balances, and tiered storage/collaboration. Executive Visuals should match the clarity—not copy its credit conversion. Price every supported model using the app's verified provider rate card, actual usage evidence, failure billing behavior, and fully loaded delivery cost. Display a preflight estimate and maximum spend before generation. Use a per-customer and per-model contribution-margin guardrail; do not cross-subsidize high-cost models with a single flat allowance.

### Initial sales motion for Uganda and international agencies

Start with founder-led outreach and paid fixed-scope pilots rather than broad paid advertising. Offer one tightly defined package (for example, a product launch creative pack with a fixed number of short-form deliverables, revisions, turnaround and usage rights). Quote in USD for international clients and show local-currency payment options only after Pesapal settlement, FX, fees and refund behavior have passed staging acceptance. For each pilot, record collected revenue, payment fees, provider charges, rendering/storage, labor, revisions, refunds and time-to-delivery. Only turn the package into a subscription when repeat demand and contribution margin are proven.


## 10. Hosting cost gate and production readiness

The current Render staging web service is on Free compute. Render documents that Free web services spin down after 15 minutes without inbound traffic, have ephemeral filesystems, and do not support persistent disks; background workers and cron jobs require paid compute. Render's public page lists paid web services from $7/month and a 1 CPU / 2 GB tier at $25/month, before any separate worker, database, storage, bandwidth or other service costs.

Official references checked 12 December 2026:
- https://render.com/docs/free
- https://render.com/hosting/docker

Do not assume the web-service headline price is the total production cost. Before launch, build a line-item monthly estimate for the canonical web service, durable worker(s), Neon usage, object storage/egress, monitoring, email, payment fees and provider minimums. Compare the total with conservative paid-customer and usage scenarios. No upgrade, new worker, new service or paid resource is authorized by this plan; obtain explicit owner approval after reviewing the exact quote.

For the initial pilot, prefer fixed-scope, manually supervised campaigns with a strict generation spend cap and a customer delivery promise that matches the actual staging-accepted capabilities. Do not sell always-on or immediate-turnaround service while the only runtime is a Free instance that may sleep.
