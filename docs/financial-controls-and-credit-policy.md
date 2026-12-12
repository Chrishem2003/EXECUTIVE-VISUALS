# Financial Controls and Credit Policy

**Document status:** Staging proposal  
**Policy owner:** Platform owner  
**Applies to:** Subscriptions, credit packs, AI generation, video transformations, audio, rendering and other metered work

## 1. Objective

Protect customer balances, prevent unpriced provider spend and ensure every billable operation can be explained from an immutable record. The system must be safe under retries, concurrent requests, worker crashes, delayed webhooks and uncertain provider responses.

This policy describes the intended control model. It does not authorise live payment processing, paid provider calls, production migrations or changes to published prices.

## 2. Financial records

Use one authoritative, append-only financial ledger for customer credit movements. Corrections must be new compensating entries. Never edit or delete a posted financial event to make a balance appear correct.

Keep these concepts separate:

- **Customer credits:** the customer's prepaid or subscription-funded usage balance.
- **Provider budget:** the platform's approved ceiling for external provider spend.
- **Provider actual cost:** the amount supported by a provider receipt or authoritative usage record.
- **Payment settlement:** money confirmed as received from a payment processor.
- **Revenue:** earned consideration under the applicable accounting policy.
- **Tax and fees:** amounts owed to tax authorities or payment processors.
- **Contribution:** revenue after direct delivery and transaction costs.

A customer credit is not cash, revenue or provider budget. A payment initiation is not a settled payment.

## 3. Quote before approval

Before presenting a generation or transformation for approval, the server must calculate a versioned quote using trusted server-side inputs.

The quote must include:

- Customer, organisation, project and job identity.
- Provider, model, operation and supported capability.
- Duration, resolution, quality settings and relevant options.
- Estimated provider cost and approved maximum provider cost.
- Currency and the dated foreign exchange evidence where conversion is needed.
- Customer credit estimate and maximum credit reservation.
- Pricing policy version and conversion rate.
- Payment fee assumptions where relevant.
- Any uncertainty, unavailable cost evidence or excluded charge.

The user interface must show the customer-facing credit amount and the maximum authorised spend before confirmation. The client must not be allowed to set the price, conversion rate, provider cost or margin policy.

If the provider price is unknown, stale or not attributable to the selected configuration, fail closed or require an explicit owner-approved exception. Do not invent a cost.

## 4. Approval and reservation sequence

The approved workflow is:

1. Authenticate the actor and resolve the organisation, project and billing account.
2. Check account status, subscription entitlement, role, project permissions and spend limits.
3. Validate provider capability, input requirements, rights and subject consent.
4. Recalculate the quote on the server using a versioned price catalogue.
5. Check the owner-defined margin floor and provider budget.
6. Obtain explicit customer approval of the displayed maximum.
7. In one durable financial transaction, create the reservation, append the reservation ledger entry, record the approved quote snapshot and claim the idempotency key.
8. Persist a provider submission intent before making an external request.
9. Submit only once under the active worker lease and submission identity.
10. Record the provider task identifier and authoritative receipt.
11. Reconcile actual provider cost and customer credits against the frozen approval snapshot.
12. Settle the ledger, release unused reserved credits and close the task only after all required evidence is durable.

No paid provider request may occur before the reservation is committed. A retry must reuse the original reservation and idempotency identity. It must never create a second debit.

## 5. Reservation state machine

| State | Meaning | Permitted financial action |
|---|---|---|
| Quoted | Estimate calculated, not approved | No debit |
| Approved | Customer accepted the displayed maximum | No provider submission until reservation |
| Reserved | Customer credits and provider budget held | Eligible for one controlled submission |
| Submitting | Submission intent recorded | No duplicate submission |
| Submission unknown | Network outcome is ambiguous | Keep the hold; reconcile before retry |
| Submitted | Provider task identifier is known | Await authoritative usage |
| Processing | Provider is working | Maintain reservation and monitor limits |
| Succeeded | Output and evidence accepted | Settle actual cost and release unused hold |
| Failed verified no charge | Provider confirms no billable work | Release reservation with evidence |
| Failed with cost | Provider reports billable work | Settle supported cost under the approved cap |
| Quarantined | Evidence conflicts or is incomplete | Freeze affected balance and require review |
| Refunded | Approved compensating entry posted | Preserve original records |

Terminal status alone is not proof that a provider did not charge. Ambiguous submissions, timeouts and unverified failures must retain the reservation until reconciled.

## 6. Settlement rules

Actual provider usage must come from an authoritative provider receipt, invoice, task record or approved metering source. Estimates must never be represented as actual cost.

Customer settlement must use the exact policy version and conversion rate recorded at approval. The amount charged must not exceed the customer's approved maximum.

If actual provider cost exceeds the approved provider budget, quarantine the task, protect the customer from an unapproved overcharge and escalate the provider variance. Do not silently debit more credits.

If the provider reports a successful task with zero net charge, record the evidence and settle according to the zero-cost policy without creating an invalid zero-value ledger movement.

Unused reservation amounts may be released only after the actual cost or verified no-charge outcome is known. The release must be idempotent and linked to the original reservation.

## 7. Payment and subscription controls

A payment processor webhook must not change a customer's entitlements merely because an HTTP request arrived.

The payment workflow must:

- Verify the provider signature and required request metadata.
- Persist the event in a durable inbox before acknowledging it.
- Deduplicate using the provider event identity.
- Reject stale, malformed or unauthenticated events.
- Process state transitions idempotently.
- Confirm the payment against the processor's authoritative transaction record when required.
- Grant subscription access or credit lots only after the configured settlement condition is met.
- Record reversals, chargebacks, refunds and disputes as separate events.
- Reconcile local payment records against processor reports on a scheduled basis.

Subscription renewals, upgrades, downgrades, cancellations, grace periods and failed-payment recovery must have explicit state transitions. Entitlements must be derived server-side from verified subscription state, not from a browser response.

## 8. Credit lot policy

Keep credit sources distinct:

- Subscription allowance.
- Purchased credit pack.
- Promotional credit.
- Approved support adjustment.
- Refund or reversal.

Each lot must record its source, grant event, owner, applicable terms, effective date and expiry policy. The customer must be able to see available balance, reserved balance, spent balance, expiry and transaction history.

Expiry, rollover and spending priority must be explicit in the relevant plan or purchase terms before checkout. Do not silently change the expiry of an already purchased lot.

Promotional credits must not be confused with purchased credits. Administrator adjustments require an authorised actor, reason, amount, before-and-after evidence and audit record.

## 9. Concurrency and abuse prevention

The financial system must withstand concurrent generation requests and repeated client submissions.

Required controls include:

- Database-enforced idempotency constraints.
- Atomic balance checks and reservations.
- Row or advisory locking where appropriate.
- Lease fencing for workers.
- Per-account, per-project and per-provider spend ceilings.
- Request, duration and parallel-job limits.
- Velocity and anomaly detection.
- Rate limiting for checkout, quote and generation endpoints.
- Separation of customer, administrator and service identities.
- No client-authoritative wallet balance or provider price.

A balance must never become negative because two jobs were approved simultaneously.

## 10. Margin and price governance

Maintain a versioned price catalogue by provider, model, operation, duration, resolution and relevant options. Record source, retrieval date, currency, effective period and approval status.

The price floor must account for direct provider cost, payment processing, foreign exchange, storage, rendering, delivery infrastructure and other variable costs. Taxes must be represented separately according to the applicable jurisdiction and accounting treatment.

The platform owner sets margin floors and provider budgets. If a quote falls below the approved floor, the system must block dispatch or require a documented owner exception. Never lower the margin silently to win a customer.

Calculate contribution at customer, project, model and provider level. Do not label gross revenue as profit.

## 11. Refunds and disputes

A refund must reference the original payment, credit grant or financial transaction. Use compensating entries rather than rewriting the ledger.

Refunds of unused purchased credits may follow the published terms and payment processor rules. Credits already consumed by provider work require evidence-based review. Chargebacks and disputed payments must trigger an entitlement and fraud review without destroying the customer's audit history.

Support staff must not be able to approve their own exceptional credit adjustments or refunds where separation of duties is available.

## 12. Reconciliation and reporting

Run scheduled reconciliation across:

- Payment processor transactions and local payment records.
- Subscription state and granted entitlements.
- Credit grants, reservations, settlements, releases and expiries.
- Provider task receipts, provider invoices and internal cost records.
- Foreign exchange evidence and payment fees.
- Customer project spend and provider budget usage.

Differences must create actionable exceptions with an owner, severity, age and resolution record. A dashboard must not hide missing provider usage behind zero.

## 13. Operational stop conditions

Stop new paid dispatch when any of the following occurs:

- The financial ledger is unavailable or inconsistent.
- A reservation cannot be committed atomically.
- Provider pricing or actual cost evidence is missing where required.
- The account, project or owner scope cannot be verified.
- The approved margin floor is not met.
- The provider budget is exhausted or uncertain.
- A payment or subscription state is disputed.
- A worker lease or idempotency state is ambiguous.
- A tenant isolation or security incident is suspected.

Existing work must be recovered or reconciled without creating duplicate provider submissions or customer debits.

## 14. Release acceptance

Before enabling live billing, demonstrate in isolated staging:

1. Concurrent requests cannot overspend an account.
2. Duplicate quote approval and worker retries cannot double-reserve.
3. A crash after reservation but before provider submission is recoverable.
4. A crash after provider submission does not cause duplicate submission.
5. Unknown provider outcomes retain the hold.
6. Verified no-charge outcomes release the hold exactly once.
7. Successful tasks settle from authoritative cost evidence.
8. Actual cost above the approved cap is quarantined without customer overcharge.
9. Duplicate, delayed and out-of-order payment webhooks do not duplicate grants.
10. Refunds, chargebacks and subscription cancellations reconcile correctly.
11. Tenant boundaries hold for every ledger, quote, job and receipt.
12. Finance reports reconcile to source events.

Passing unit tests alone is insufficient. The isolated staging workflow, database transaction behaviour and payment sandbox must all be accepted before public billing is enabled.
