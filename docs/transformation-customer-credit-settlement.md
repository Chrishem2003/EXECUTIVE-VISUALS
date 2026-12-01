# Transformation customer-credit reservations

## Approval-time commercial quote

A transformation plan is approved only when the server-side customer-credit policy is configured. The approval RPC stores:
- estimated provider cost in integer USD micros
- maximum approved provider budget in integer USD micros
- estimated customer credits
- maximum customer credits to reserve
- immutable credit-policy version and credits-per-USD rate

The SQL approval function independently recomputes both customer-credit quotes using integer arithmetic and rejects mismatches. The policy snapshot is returned with the plan and is used again at settlement; changing the runtime conversion rate does not retroactively change an approved plan.

## Before provider submission

The worker first validates the approved plan, private source media, provider quote and active queue lease. It then calls the atomic customer-credit reservation RPC before moving the task to the submitting state and before any provider generation POST.

The reservation RPC:
- verifies the exact video.transform job, owner, project, worker lease and task
- verifies the persisted adapter/model and approval snapshot
- locks the customer's active credit account
- checks available ledger balance
- appends an immutable negative transformation_reserve entry
- records a unique reservation keyed by task and job
- returns the reservation and ledger-entry IDs

A missing account, insufficient balance, expired lease, mismatched approval, or missing migration prevents provider submission. Reservation retries use the same task idempotency key and cannot debit the customer twice.

## After successful output and cost verification

The worker settles only after the transformation task has persisted:
- a private output asset
- passing visual-QA evidence
- exact provider actual cost and currency
- provider task ID and authoritative cost evidence

The settlement RPC verifies the persisted task and evidence, checks actual provider cost against the approved provider budget, recomputes customer credits using the saved policy snapshot, and rejects any amount above the reservation. It then appends an immutable settlement/refund ledger receipt and a separate provider-cost ledger record.

The settlement is idempotent. A replay with the same evidence returns the original ledger receipt; conflicting actuals or evidence are rejected.

## Submission failures

- A documented, definitive Runway no-submission response (HTTP 4xx, rate limit, or documented load-shedding response) is not treated as a billable generation. The worker either safely resets a documented retryable rate-limit/server response to the reserved state, preserving the same customer-credit hold, or marks a permanent rejection and releases the hold with a separate immutable refund entry.
- Network timeouts, undocumented HTTP 500 responses, unreadable submission receipts, and other ambiguous outcomes are not released. They remain in reconciliation/quarantine because a provider task may have been created.
- A provider failure without authoritative proof of non-submission also keeps the customer-credit hold for operator reconciliation.
- The release RPC requires the exact persisted definitive-rejection state, matching rejection code, active job lease, no provider task ID, and a verified_no_submission evidence object.

This is deliberately conservative: unresolved provider charges never silently become free generations, and credits are not released on an ambiguous outcome.

## Staging rollout

Migration 0021_transformation_customer_credit_reservations.sql is source-controlled but is not applied automatically. Apply it only to the separately approved Neon staging branch after checking the target branch and migration state. The transformation worker readiness check requires the new tables and reserve, settle, and release RPCs. Production deployment, production migrations, paid provider execution, and live customer charging remain separately gated.
