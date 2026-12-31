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

Approved plans retain all three execution permissions as `false`. Measured outcomes can be recorded only against an approved plan whose exact source report and snapshot revision are still current. Outcomes are persisted in the existing campaign workspace document, deduplicated by a stable input digest, and returned by the experiment GET endpoint. Each campaign is limited to 100 outcomes and each project to 1,000 outcomes. Each submitted measurement payload is limited to 64 KB, with the existing 512 KB document safety bound applied to persisted outcome records. Recording an outcome never authorizes generation, budget changes or publication. A future execution integration must separately enforce the existing project budget, quote, rights, creative assurance, workflow admission, explicit user approval, and financial ledger controls.

## API

All routes are authenticated and scoped to a project and campaign:

- `GET /api/core-postgres/projects/:projectId/campaigns/:campaignId/creative-experiments`
- `POST /api/core-postgres/projects/:projectId/campaigns/:campaignId/creative-experiments`
- `POST /api/core-postgres/projects/:projectId/campaigns/:campaignId/creative-experiments/:planId/approve`
- `POST /api/core-postgres/projects/:projectId/campaigns/:campaignId/creative-experiments/:planId/outcome`

Writes require a workspace revision. Existing owner/editor permissions govern drafting and outcome recording; only the project owner can approve a brief. Outcome retries are idempotent: if a response is lost, the same measurement payload can be replayed after a workspace revision change, but only after the server revalidates the approved plan and exact source report identity. Reads remain membership-scoped.

## Storage and limits

Plans reuse the existing campaign-intelligence workspace document. No parallel database, table, migration, storage bucket or external service is introduced. The API caps plans at 100 per campaign and 1,000 per project, and enforces a 512 KB serialized experiment-plan bound.

The stable plan key is a deterministic deduplication identifier only. It is not a cryptographic integrity digest, signature, authorization token or proof of authenticity.

## Measurement guidance

The default operational pilot thresholds are 1,000 impressions per arm, 10 conversions per arm and at least seven days. These are directional minimums, not a statistical significance guarantee. Before scaling, teams must record attribution settings and assess contribution margin, refund exposure, provider cost, customer charge and other variable costs.

## Outcome evaluation

The outcome evaluator compares a control and treatment only when currency, attribution model and attribution window match. Each arm must meet the default minimum of 1,000 impressions, 10 conversions and seven reporting days. It evaluates the declared primary metric, declared guardrails and contribution after the supplied media, provider, payment, refund and other variable costs. A treatment is only marked directionally favored when it clears the primary improvement threshold, stays within guardrails and does not reduce contribution per 1,000 impressions.

The evaluator deliberately does not declare a statistical winner, claim causal lift, or authorize generation, budget changes or publication. Its method is explicitly an observational arm comparison: imported data alone does not prove randomized audience allocation, mutually exclusive audiences, or statistical significance. Meta and TikTok provide native split-test workflows that can randomize non-overlapping audience groups; Google Ads supports experiments that split traffic or budget. A future platform connector must ingest and verify the platform experiment identity, allocation and result evidence before Executive Visuals can label a result as a platform-randomized experiment. Until then, all stored results remain directional observational comparisons. Contribution is explicitly not net profit; customer acquisition, taxes, overhead, working capital and other unprovided costs may remain outside the supplied inputs. Missing or mismatched attribution data must be corrected before comparing arms.

## Platform research boundary

- Meta A/B testing: https://business.facebook.com/business/measurement/ab-testing/ — describes audience splits designed to be even and statistically comparable.
- TikTok split testing: https://ads.tiktok.com/resources/help/article/split-testing — describes equal audience groups and a statistical result workflow.
- Google Ads experiments: https://support.google.com/google-ads/answer/10682377 — describes splitting budget or traffic between the original and experiment.

These native capabilities are not silently assumed by CSV imports. Integration requires official account authorization, platform-specific experiment IDs, and reconciliation of allocation and reporting definitions.

## Verification

The isolated API tests cover persistence, idempotency, role authorization, workspace revision conflicts and stale evidence rejection. UI contract tests cover the connected drafting and approval controls and their execution-safety messaging. The outcome evaluator tests cover sample gates, matched attribution, guardrail regression, contribution comparison, decline/equality semantics and permanent execution denials. API tests cover authenticated role enforcement, approved-plan requirements, exact source report freshness, persistence, GET retrieval, malformed measurements and idempotent retries.

## Customer workspace outcome history

The campaign creative-performance workspace now retrieves stored experiment outcomes alongside their evidence-bound briefs. Each outcome is displayed under its originating plan with its recorded timestamp, source snapshot revision, evaluator interpretation and methodology flags for verified platform randomization, audience exclusivity, statistical significance and causal claims. Missing verification is displayed as **No**, not inferred from imported metrics. This history is read-only in the workspace; it does not trigger generation, credit charges, budget changes or publication. Outcomes remain scoped to the selected PostgreSQL project and campaign.

## Creative Intelligence Memory (Batch 475)

The project workspace now compiles an explainable creative memory from explicitly owner-approved campaign learnings. Approval records retain the source campaign, insight, report ID, platform and reporting period, plus the approving owner and a 180-day expiry. Draft, low-confidence, unapproved, expired or lineage-incomplete records are excluded rather than silently promoted.

Memory is project-scoped because it is built only from the current project's existing campaign-intelligence workspace document. It is not shared across projects, agencies or client tenants. Eligible entries preserve the metric, observed value, confidence, creative elements and source lineage. Guidance frames each pattern as a hypothesis to re-check against current brand rules, rights, audience, offer and fresh evidence, not as a guaranteed result.

The campaign workspace GET response exposes a bounded memory summary with included entries, exclusion reasons and safeguards. New campaign briefs inherit only currently eligible entries, not the raw historical approval list. Memory expires after 180 days, including a fallback expiry for older records that have valid lineage. No new table, migration, bucket, service, provider call, credit charge, ad-account action, budget mutation or publication path is introduced.

Verification covers approval eligibility, missing lineage, confidence filtering, expiry, bounded ordering, API retrieval and isolation between two project workspaces.
