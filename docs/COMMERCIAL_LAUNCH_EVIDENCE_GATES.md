# Commercial launch evidence gates

## Purpose

This is a release-readiness control, not a deployment switch. It gives the product team one explicit evidence checklist for the remaining hosted-commercial critical path. The evaluator consumes supplied evidence only; it does not probe infrastructure, infer success from configuration, spend credits, call providers, mutate billing, migrate data or deploy services.

## Required gates

| Gate | Required evidence before a human release review |
| --- | --- |
| Durable worker recovery | Isolated staging proof of lease expiry, restart recovery, retry idempotency and no duplicate provider submission or settlement. |
| Provider/model matrix | Exact provider, model and operation contract; real worker adapter; quote and price source; output ingestion; actual-cost resolver; explicit disabled state for unsupported pairs. |
| Private storage | Authenticated upload/download round-trip, checksum verification, tenant isolation, signed URL expiry and deletion/recovery behavior against the dedicated private staging bucket. |
| PostgreSQL cutover | Application workflow and job paths on isolated PostgreSQL, data migration rehearsal, rollback evidence and proof that hosted services no longer depend on SQLite. |
| Billing webhooks | Paddle and Pesapal staging checkout, signature verification, replay/idempotency, subscription lifecycle reconciliation and refund/chargeback handling. |
| Cost reconciliation | Provider-reported actual spend reconciled to reservations, customer credit ledger, refunds and project caps; estimates and reservations must never be represented as actual spend. |
| C2PA provenance | Genuine signed fixtures, tamper tests, trust-policy outcomes, derivative ingredient lineage and post-export verification. Signing remains disabled without approved protected key management and certificate policy. |
| Backup and restore | Successful isolated restore exercise, recovery-point/recovery-time evidence, alert delivery and an accountable operational runbook. |

## Evidence contract

A gate may be passed, review, blocked or not_run. Missing evidence remains not_run. A pass requires a non-empty evidence reference and a valid, non-future verification timestamp. Evidence older than 30 days is downgraded to review; an expired evidence record cannot pass. Any blocked gate makes the overall decision blocked. All eight fresh passes yield only ready_for_human_release_review.

The report always keeps human release approval, production deployment, paid provider execution, billing mutations and database migrations false. A human must separately inspect the evidence, approve the release plan and authorize each consequential action.

## Existing work this consolidates

The checklist deliberately maps to open critical-path work rather than replacing it: #209 (governed cloud execution), #210 (project budgets and customer delivery), #238 (C2PA verification and provenance-aware exports), #953 (PostgreSQL workflow-executor cutover), #4 (private cloud storage), #994 (real transformation dependency composition), and #1039 (production auto-deploy guard). Provider expansion under #944 remains gated by exact adapter, price, consent and settlement evidence.

## Verification

Run npm run verify:production-readiness. The commercial gate tests are included in that command. All tests use deterministic evidence fixtures and do not connect to live services.