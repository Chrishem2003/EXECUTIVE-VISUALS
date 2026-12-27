# Agency pilot operations and recovery runbook

## Purpose and operating boundary

This runbook defines how Executive Visuals should operate its first paid agency pilots without pretending that staging checks are production evidence. It consolidates the existing workflow queue, financial ledger, private asset handling, client handoff, monitoring and backup procedures.

**Current release posture:** staging-first. Production services, production data, production credentials, live payments and live provider execution are outside this runbook's authorization. A checklist item is not complete until its evidence is recorded for the exact environment and release commit.

Do not:
- enable provider traffic, billing, refunds or publication to make a demo appear successful;
- treat a queued, submitted or provider-unknown job as completed;
- manually edit queue, credit, payment or settlement rows to repair a customer-visible state;
- replay a provider submission whose outcome is unknown until reconciliation proves whether the provider accepted it;
- claim that backups are off-site, that RTO is known, or that alert delivery works without the corresponding successful evidence;
- move this runbook's staging approvals to production by copying environment variables.

## 1. Agency pilot intake and acceptance

Before accepting a paid pilot, create a project-scoped engagement record and agree in writing:
- client identity and authorized approver;
- campaign objective, channels, audience and brand assets;
- deliverables, formats, quantities and target dates;
- included revision allowance and approval checkpoints;
- excluded work and change-request pricing;
- customer price, currency, tax/fee treatment, payment milestones and cancellation/refund terms;
- who owns rights and releases for supplied images, footage, music, talent and trademarks;
- final delivery method, access expiry and client acceptance criteria.

Use the client-safe agency handoff export for customer-facing scope and delivery details. Do not expose internal provider costs, credit balances, margin, risk notes or internal action plans in the client handoff. Do not represent an export as proof of payment, an invoice, an email delivery or a published asset.

No production work starts until the commercial authorization and applicable payment state are verified by the server-side ledger and the designated operator. A screenshot, browser redirect or customer assertion is not payment evidence.

## 2. Daily operating checks

For each active pilot, the operator records:
1. release commit and environment under test;
2. application health result and timestamp;
3. worker/queue readiness, last heartbeat and oldest queued-job age where available;
4. jobs in queued, processing, blocked, failed and reconciliation-required states;
5. unresolved provider submissions and expiring leases;
6. customer-credit reservations versus settlements/releases;
7. provider actual-cost receipts and evidence references;
8. private asset ingest, checksum and client-delivery status;
9. payment/webhook reconciliation exceptions;
10. open client requests, next owner and due time.

Use authoritative database-backed reports and immutable ledger events. Never infer revenue, completion or profit from a UI label alone. Keep unknown costs separate from verified costs.

## 3. Queue failures and safe recovery

| Observed state | Operator action | Prohibited shortcut |
|---|---|---|
| Queued, not yet claimed | Check worker readiness, queue age, concurrency and dependency health. Leave it queued or use the supported retry path. | Do not create a second job for the same customer request. |
| Processing with a live lease | Allow the lease owner to continue; inspect heartbeat and bounded progress. | Do not claim or complete the job from another worker. |
| Expired lease, no provider submission ambiguity | Let the fenced recovery path reclaim it; verify attempt count and next availability. | Do not reset attempts or clear lease columns manually. |
| Provider submission outcome unknown | Mark/retain blocked or reconciliation-required; query the provider using the persisted provider request/task identity and reconcile actual status. | Never submit a duplicate generation merely because the local response timed out. |
| Provider accepted, output ingestion pending | Resume the existing task using its provider identity; verify private object ownership, checksum and asset linkage. | Do not create a new provider task or expose a temporary public URL. |
| Verified transient failure before provider acceptance | Retry only through the existing idempotent job path and within its configured attempt ceiling. | Do not bypass idempotency or extend attempts without review. |
| Permanent failure, invalid scope or exhausted attempts | Quarantine/block with sanitized reason; notify the project owner and preserve audit evidence. | Do not mark success, silently discard the job or refund without ledger evidence. |
| Customer/provider settlement mismatch | Freeze further billable work for the affected request; reconcile immutable reservation, actual receipt and settlement records. | Do not edit balances or estimate actual charges from catalog prices. |

A recovery is complete only when the same logical request has one authoritative terminal state, current lease fencing is respected, the financial ledger is reconciled, and required output evidence is present. Repeated retries are not proof of recovery.

## 4. Monitoring and incident response

The existing monitoring workflow is manual-only. Before each staging acceptance session:
- verify the protected staging health URL and alert webhook configuration;
- dispatch the health probe and record its workflow run, commit, timestamp and result;
- dispatch the synthetic test alert and require an HTTP 2xx delivery result;
- record the person responsible for watching alerts and the escalation contact.

A scheduled GitHub Actions workflow is best-effort and is not an uptime monitor or paging SLA. Do not enable recurring monitoring or production alert configuration until destination ownership, thresholds and escalation have been tested. An independent external monitor is still required for a production service.

### Incident severity and response

- **Critical:** suspected tenant/data exposure, incorrect financial ledger movement, duplicate paid provider work, production outage, or corrupted/unrecoverable customer assets. Stop affected execution and publication, preserve logs/IDs, restrict access if needed, notify the owner immediately, and do not retry or mutate financial records until reviewed.
- **High:** queue backlog affecting committed delivery, worker unavailable, repeated provider failures, webhook/reconciliation backlog, or private asset delivery failure. Assign an operator, preserve request/job/provider IDs, communicate an honest delivery update, and use the supported recovery path.
- **Normal:** isolated non-billable UI issue, client clarification or revision request that does not threaten data, money or delivery. Track it against the engagement and agreed response window.

For every incident record: incident ID, environment, release SHA, first observed time, affected project/job/payment/asset IDs, customer impact, actions taken, approvals, evidence links, current status and post-incident corrective action. Never place secrets, full payment credentials or unnecessary personal data in the incident record.

Do not promise a fixed response SLA until staffing, alert delivery and support coverage have been approved and communicated contractually. For each pilot, publish an agreed support window and escalation contact before work begins.

## 5. Backups and restore operations

The encrypted staging backup workflow performs a staging export and a restore rehearsal into disposable local PostgreSQL. Run it manually from the protected staging environment and retain the workflow run, encrypted artifact ID, manifest/checksum result and restore verification evidence.

Important limitations:
- the workflow is not a production backup;
- GitHub Actions artifact retention is temporary, not an independently controlled off-site backup destination;
- the unified database/media recovery audit currently depends on a private off-site R2 bucket and protected credentials that have not been established;
- full application RTO remains unmeasured until an isolated database-and-media restore is completed and the application is validated.

Before commercial production launch, approve an independent private backup destination, encryption-key custody, retention and deletion policy, named restore owner, recovery-point target, recovery-time target and a scheduled restore exercise. Do not create paid storage or change production backup settings without explicit cost and owner approval.

A restore rehearsal must use an isolated target. Verify database integrity, foreign keys, tenant/RLS protections, private object checksums, application startup, authentication, queue/worker readiness and a representative customer workflow before declaring recovery complete.

## 6. Payments, credits and refunds

For Uganda and wider African market pilots, retain Pesapal and other locally approved payment methods alongside international providers, subject to actual merchant onboarding, currency and method acceptance.

The existing Pesapal/Paddle sandbox acceptance checks credentials, plan-price mapping and IPN registration; it does not prove a completed sandbox transaction or live settlement. Before accepting live money, separately verify:
- merchant approval and enabled payment methods/currencies;
- exact registered callback/webhook URLs and signature validation;
- server-side provider transaction lookup and amount/currency/reference match;
- duplicate webhook and replay idempotency;
- subscription, one-off payment, cancellation and refund state transitions;
- payment-to-entitlement/credit grant reconciliation and ledger audit;
- customer support and refund ownership.

Never grant credits from a browser redirect or unverified webhook alone. Refunds must be authorized and reconciled against the original provider transaction and internal ledger. Keep live mode disabled until a separately approved end-to-end acceptance is complete.

## 7. Client delivery and closeout

Before delivery, confirm:
- every deliverable passed the agreed human review and rights/consent checks;
- source and generated assets are private and scoped to the correct client/project;
- final files have been verified and are retrievable through the approved access path;
- revisions used and remaining are accurate;
- the client-facing handoff contains only approved client-safe fields;
- acceptance, delivery timestamp and any outstanding action are recorded.

Closeout records verified revenue, provider actual costs, payment fees, support/revision reserves and contribution margin separately. Unknown costs remain unknown; do not report an estimated margin as realized profit.

## 8. Release gate for the first paid production pilot

A pilot is **not operationally ready** until all applicable items have evidence:
- [ ] Exact release commit passes required CI and staging smoke tests.
- [ ] Complete quote → customer authorization → durable admission → execution → private delivery flow succeeds in isolated staging.
- [ ] Restart/expired-lease recovery, duplicate replay, fencing, bounded retries, blocked-state handling and provider-unknown reconciliation are tested.
- [ ] Customer reservation, provider budget reservation, actual-cost settlement and failure release/reconciliation are verified in the ledger.
- [ ] Monitoring health probe and synthetic alert delivery are confirmed; an accountable human is assigned.
- [ ] Staging encrypted backup and full restore rehearsal pass; production backup plan is separately approved.
- [ ] Private asset access, tenant isolation and delivery receipts are verified.
- [ ] Payment sandbox transaction/webhook/reconciliation tests pass; live merchant approval is separately documented before live payment.
- [ ] Support window, escalation contact, incident record and client change/refund terms are agreed.
- [ ] Owner explicitly approves the production release and any provider, payment, storage or compute spending.

Until then, the correct status is **staging-verified / production-not-approved**, with each missing item named. Do not collapse partial evidence into a general “business operational” claim.
