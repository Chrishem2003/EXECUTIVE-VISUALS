# Batch 357 — atomic subscription concurrency limits

Date: 17 December 2026  
Scope: canonical staging integration and disposable PostgreSQL CI only.

## Objective

Enforce each customer's server-resolved `limits.maxConcurrentJobs` at the same database transaction boundary that admits a billable video job and reserves provider/customer financials.

## Implementation

- Both the multi-shot approval path and quote-bound workflow-node path resolve the active subscription on the server and require a bounded positive `maxConcurrentJobs` value.
- The value is passed separately as a trusted SQL parameter. It is deliberately excluded from immutable job input and idempotency hashes so a plan change cannot corrupt replay semantics.
- A new Neon SQL overload serializes billable video admissions per owner using a transaction-scoped advisory lock.
- It creates or replays the idempotent job, then checks the count of active `video.generate` jobs before financial reservation. A new job that exceeds the ceiling is rolled back with `SUBSCRIPTION_LIMIT_EXCEEDED`.
- Idempotent replays remain available without a fresh subscription lookup or a current concurrency allowance because they create no additional work.
- The old 8-argument SQL overload remains as a replay-only compatibility wrapper; it fails closed for new job admissions without a server-resolved limit.
- The staging API login receives execute permission only on the new 9-argument function.

## Verification

- Approval repository tests verify the trusted limit is a separate SQL argument and missing limits fail before enqueue.
- Adapter tests verify bounded limit validation and replay compatibility.
- Migration contract tests verify owner serialization, the active-job count, replay bypass, and that the concurrency check occurs before financial reservation.
- Disposable PostgreSQL financial and workflow-execution CI workflows apply migration 0038 after their existing migration chain.

## Safety

This is source-controlled staging hardening. The migration has not been applied to the connected Neon staging database or production. No live provider calls, customer credit grants, subscription changes, checkout activation, production migrations or deployments are performed by this PR.
