# Executive Visuals
## Africa-first commercial and compliance plan

**Status:** Staging proposal for owner review  
**Planning horizon:** First 12 months after controlled launch  
**Initial operating market:** Uganda, followed by East African expansion and international sales

## 1. Commercial thesis

Executive Visuals should become a creative production operating system for businesses that need reliable, repeatable marketing output. It should not compete only on access to a large catalogue of models. Its commercial value is the complete process: brief, creative direction, storyboard, production, editing, review, approval, delivery and cost reporting.

The company should be founded in Africa and built for a global market. Local payment access, currency clarity, regional customer support and practical workflows for African businesses are strategic advantages. The product quality, reliability and governance standards must remain international.

The first market entry should focus on customers with recurring content demand and a clear business outcome. Do not attempt to serve every creator segment equally at launch.

## 2. Initial customer wedge

Prioritise two customer groups for the first commercial cohort.

### Marketing agencies and small production studios

Their recurring needs include campaign variants, client approvals, brand consistency, multiple workspaces, predictable budgets and repeatable delivery. They are the strongest initial fit for team subscriptions and recurring revenue.

### Businesses with frequent product and promotional content

Start with e-commerce and retail, hospitality, real estate and professional services. Their content can be packaged into repeatable monthly production plans with measurable delivery commitments.

Independent creators remain an important acquisition channel, but the first product promise should be anchored in business outcomes rather than model novelty.

## 3. Offer design

The initial public price points remain hypotheses until provider-cost and customer-usage cohorts have been measured.

| Plan | Proposed monthly price | Intended use |
|---|---:|---|
| Starter | US$9 | First projects, limited generation and editing |
| Professional | US$29 | Regular independent production |
| Studio | US$79 | Small teams and recurring campaigns |
| Agency | US$199 | Multiple clients, pooled budgets and approvals |
| Enterprise | Negotiated | Governance, procurement and tailored service |

Do not publish a plan until its included credits, concurrency, storage, export limits, support level and overage behaviour are specified. Avoid unlimited generation in the initial commercial offer.

The subscription should pay for product access, collaboration and a defined included allowance. Variable provider work should use metered credits or a separately approved project budget. Additional credit packs should be available without forcing customers to upgrade their subscription.

Agency value should be expressed in operational capability: client workspaces, brand kits, reusable campaign templates, approval stages, shared credit pools, spend limits, audit history and delivery reporting.

## 4. Pricing and unit economics

Maintain a versioned price catalogue by provider, model, operation, resolution, duration and relevant options. Public provider prices are reference inputs, not a substitute for the exact commercial rate returned for the selected configuration.

The model cost can vary substantially by provider and configuration. Runway Dev's published Seedance 2.5 rates are US$0.20 per second at 480p, US$0.30 at 720p, US$0.68 at 1080p and US$1.10 at 4K, with an US$0.80 minimum generation charge and additional charges for input video references. Runway's current provider comparison lists US$1.14 per second for Seedance 2.5 at 1080p on the Higgsfield API. Treat these as dated reference prices, not universal model rates. Confirm the exact provider, resolution, duration, references, minimum charges and commercial terms for every quote.

For each operation, calculate:

- Provider charge and any minimum task charge.
- Payment processing fee and payout fee.
- Foreign exchange spread and conversion cost.
- Storage, bandwidth, media preparation, transcoding and rendering.
- Moderation, quality assurance and support allowance.
- Refund, dispute and failed-task exposure.
- Applicable tax treatment.

Use this pricing equation as the minimum commercial control:

**Required pre-tax customer revenue = direct variable delivery cost / (1 − target contribution margin − percentage payment fee).**

Add fixed transaction charges and applicable taxes using the correct treatment for the customer's jurisdiction. The owner must approve the target margin and the model-level price floor. Do not hard-code a margin assumption before real cost data exists.

For subscriptions, set included credits from the approved monthly variable-cost allowance. Monitor actual credit utilisation by cohort and adjust allowances only through a published plan change. A customer who uses a high-cost model should not be subsidised invisibly by customers who use inexpensive tools.

## 5. Credit and billing offer

Customer credits are a usage unit, not cash and not the provider's own credits. Keep subscription allowances, purchased credits, promotional credits and support adjustments as separate ledger lots.

The customer must see the model, configuration, estimated credits and maximum authorised credits before paid work begins. Reserve the approved maximum before provider submission. Settle against authoritative provider usage and release the unused amount. Keep uncertain submissions reserved until they are reconciled.

Recommended commercial controls:

- A monthly allowance is granted once per verified billing period.
- Purchased packs have separate terms and a separate ledger source.
- Promotions have explicit eligibility, value and expiry.
- No negative balances or silent administrator grants.
- Refunds use compensating ledger entries and reference the original transaction.
- No automatic top-up until the customer has expressly enabled it and set a limit.
- Usage limits and spend controls apply at account, project and provider level.
- A customer can inspect a clear transaction history and download invoices or receipts.

Credit conversion rates and model prices must be versioned. The quote approved by a customer remains the governing quote for that job even if the price catalogue changes before settlement.

## 6. Uganda and regional payment strategy

Offer payment methods according to what the merchant account and payment provider have actually enabled. Do not assume that a payment method is available for every currency, account type or recurring schedule.

### Local collection

Mobile money is important for one-time subscription purchases, credit packs and invoice settlement. Flutterwave's published Uganda pricing currently lists local wallet and mobile-money collection at 3% and local card collection at 4.8%, excluding VAT and other applicable local taxes. Model the fee in the price floor and confirm the live merchant agreement before launch.

Pesapal supports local mobile money and cards in Uganda. Its published recurring-payment documentation describes scheduled recurring card payments for Visa and Mastercard. It requires the merchant integration to identify the account and to verify recurring IPN events by fetching the transaction status. Treat the IPN as a notification, not proof of settlement.

### Recommended payment sequence

1. Use a verified local gateway for one-time mobile-money and card collection.
2. Enable recurring card billing only after the merchant account, API version, customer consent and cancellation flow have been tested end to end.
3. For mobile-money customers without an enabled recurring mandate, use renewal reminders and customer-initiated payment links rather than pretending the wallet is automatically recurring.
4. Keep a secondary payment route available for service continuity, but never grant entitlements twice when both providers report the same customer payment.
5. Reconcile payment provider reports, local ledger entries, refunds and chargebacks daily.

Before launch, test the full path for successful payment, delayed notification, duplicate notification, failed payment, cancellation, refund, dispute and recurring renewal. Confirm settlement timing and payout charges because collection is not the same as cash available in the company's bank account.

## 7. Go-to-market plan

### Preparation

Build three complete demonstration projects that show business outcomes: a product launch campaign, a hospitality campaign and a real-estate campaign. Each demonstration should show the brief, creative treatment, storyboard, production stages, review, final assets and a transparent example cost breakdown.

Prepare a concise website, clear pricing, sample deliverables, a product tour, terms, privacy notice, refund policy and a human support contact. Marketing claims must match verified production capability.

### Design-partner cohort

Recruit a small group of agencies and businesses willing to run real monthly campaigns. Offer a time-limited founding-customer arrangement with clear usage limits in exchange for structured feedback and permission-based case studies.

Measure activation, time to first approved asset, revision rate, delivery success, repeat projects, paid conversion and support load. Do not use free credits as a substitute for customer validation.

### Repeatable acquisition

Build partnerships with creative agencies, local production professionals, business associations, e-commerce service providers and digital marketing consultants. Publish useful campaign breakdowns and customer-approved case studies. Demonstrate production speed, consistency, cost control and delivery quality rather than generic AI claims.

### Expansion

Expand to additional East African markets only after local payment collection, currency display, tax handling, support and provider availability have been validated for each market. International sales should follow the same operational standards and use the currencies and payment methods actually supported.

## 8. Commercial operating dashboard

The owner should review the following monthly, with daily exception monitoring for finance and operations:

- Monthly recurring revenue, annual recurring revenue and collected cash.
- New paid accounts, activation, conversion, churn and expansion.
- Average revenue per account and revenue by customer segment.
- Provider cost, payment fees, foreign exchange, storage and rendering cost.
- Contribution margin by customer, project, model and provider.
- Reserved credits, unused credit liability and reconciliation exceptions.
- Payment success, payment delay, chargebacks and refunds.
- Job success, provider failure, queue age, recovery time and delivery success.
- Customer approval time, revision rate, repeat campaign rate and retention.
- Customer acquisition cost, payback period and referral contribution.

Revenue, cash collected, unused credit liability and profit must be reported separately. Do not treat the sale of unused credits as fully earned profit.

## 9. Legal, privacy and trust obligations

The Uganda Data Protection and Privacy Act applies to persons processing personal data in Uganda and to persons outside Uganda who process personal data relating to Ugandan citizens. The Personal Data Protection Office provides registration and compliance guidance. Before customer onboarding, obtain advice on the company's controller and processor roles, registration obligations, data protection officer responsibilities, cross-border processing, retention, consent and data-subject requests.

The platform should maintain:

- A privacy notice and clear purposes for every category of personal data.
- Customer terms, subscription terms, refund and cancellation policy.
- Data processing agreements for enterprise customers and relevant vendors.
- A vendor register with location, data categories and security review.
- Retention and deletion schedules for customer assets, prompts, outputs and logs.
- Consent and rights records for identifiable people, voices, likenesses and supplied material.
- A documented process for access, correction, objection and deletion requests.
- Incident response, breach assessment and customer notification procedures.
- Access controls, encryption, audit trails, backups and tested restoration.
- A process for copyright complaints and removal of disputed material.

Cross-border hosting and processing must be assessed against applicable Ugandan requirements and contractual safeguards. Do not promise that data is stored only in Uganda unless the infrastructure and vendor contracts prove it.

## 10. Provider and model governance

Keep an approved provider register. Each entry should include supported capabilities, current price source, data handling terms, processing location where known, service limits, failure behaviour, refund rules, commercial-use terms and a tested fallback.

Route work based on quality, capability, actual cost, latency and availability. Do not choose a provider solely because its headline price is lowest. A fallback provider must not be invoked automatically if doing so changes the customer's approved cost or material output characteristics.

Review provider terms and price schedules monthly. Suspend a model when cost evidence, rights, consent, output quality or settlement behaviour cannot be verified.

## 11. Operating cadence and launch gates

**Daily:** payment and provider reconciliation, queue health, stuck jobs, failed exports, security alerts and customer-impacting incidents.

**Weekly:** product quality, support issues, provider performance, credit utilisation, marketing funnel and cash forecast.

**Monthly:** management accounts, model-level contribution, plan profitability, churn, supplier review and risk register.

**Quarterly:** pricing review, access review, privacy review, disaster recovery exercise, strategy and board or owner review.

Public launch requires successful customer journeys, verified payments, reservation and settlement tests, tenant isolation, private storage, backup restoration, customer support readiness, approved legal documents and an explicit production release decision.

## 12. Decision principle

The company should scale only when customers repeatedly receive valuable work and the economics remain positive after all variable delivery costs. Growth that depends on hidden provider subsidies, unclear credit liabilities or unsupported marketing claims is not sustainable.

The objective is a durable African-founded software business with repeat customers, international standards, measurable contribution margin and a product that becomes more valuable as customer workflows, brand assets and teams grow.

## Reference material

- Runway Dev pricing: https://dev.runway.com/pricing
- Runway subscription plans: https://runway.com/pricing
- Higgsfield API pricing: https://open.higgsfield.ai/pricing
- Flutterwave Uganda pricing: https://www.flutterwave.com/ug/pricing
- Pesapal Uganda business and API information: https://www.pesapal.com/ug/business/online/api-plugins
- Pesapal recurring payments documentation: https://developer.pesapal.com/how-to-integrate/e-commerce/api-30-json/recurringpayments
- Uganda Data Protection and Privacy Act: https://publications.ulrc.go.ug/laws-of-uganda/19/acts/218
- Uganda Personal Data Protection Office: https://pdpo.go.ug/
