# Creative experiment workspace

## Purpose

The creative experiment workspace turns imported, revisioned ad-level performance evidence into controlled creative hypotheses. It is a planning and review feature. It is not an ad-buying or autonomous execution feature.

## Evidence source

Plans are drafted only from the latest campaign-scoped creative-performance report whose analysis status is `ready`. Each plan retains:

- the source report ID;
- the exact creative snapshot revision and reporting period;
- currency and creative identity;
- the diagnostic signal and confidence label;
- a single proposed variable to change;
- an objective-aware primary metric and guardrails.

The diagnostics are descriptive. They do not prove causality, incremental lift, audience fatigue, or net profitability. Attribution settings, audience composition, placements and reporting definitions can materially affect results.

## Lifecycle

1. **Draft** — an editor creates plans from the latest usable report. Repeated requests are idempotent for the same source evidence and hypothesis.
2. **Owner approval** — a project owner approves the brief only if the latest report still has the exact source snapshot revision used by the plan.
3. **Stale** — when a newer performance report is imported, older plans are marked stale and can no longer be approved. Approval history is retained. Create a new plan from the current evidence.
4. **Execution remains separate** — approval does not authorize generation, provider spend, credit reservation, budget modification, ad-account access or publication.

Approved plans retain all three execution permissions as `false`. A future execution integration must separately enforce the existing project budget, quote, rights, creative assurance, workflow admission, explicit user approval, and financial ledger controls.

## API

All routes are authenticated and scoped to a project and campaign:

- `GET /api/core-postgres/projects/:projectId/campaigns/:campaignId/creative-experiments`
- `POST /api/core-postgres/projects/:projectId/campaigns/:campaignId/creative-experiments`
- `POST /api/core-postgres/projects/:projectId/campaigns/:campaignId/creative-experiments/:planId/approve`

Writes require the workspace revision last read by the client. Existing owner/editor permissions govern drafting; only the project owner can approve a brief. Reads remain membership-scoped.

## Storage and limits

Plans reuse the existing campaign-intelligence workspace document. No parallel database, table, migration, storage bucket or external service is introduced. The API caps plans at 100 per campaign and 1,000 per project, and enforces a 512 KB serialized experiment-plan bound.

The stable plan key is a deterministic deduplication identifier only. It is not a cryptographic integrity digest, signature, authorization token or proof of authenticity.

## Measurement guidance

The default operational pilot thresholds are 1,000 impressions per arm, 10 conversions per arm and at least seven days. These are directional minimums, not a statistical significance guarantee. Before scaling, teams must record attribution settings and assess contribution margin, refund exposure, provider cost, customer charge and other variable costs.

## Verification

The isolated API tests cover persistence, idempotency, role authorization, workspace revision conflicts and stale evidence rejection. UI contract tests cover the connected drafting and approval controls and their execution-safety messaging.
