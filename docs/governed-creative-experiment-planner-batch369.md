# Governed Creative Experiment Planner — Batch 369

## Purpose

Batch 369 turns approved campaign variants into a persisted, reviewable experiment plan. It is a planning and governance feature, not an ad-platform activation integration.

## API

- `GET /api/core-postgres/projects/:projectId/campaigns` now includes the project's recent experiment plans.
- `GET /api/core-postgres/projects/:projectId/campaigns/:campaignId/experiments` lists plans for one campaign.
- `POST /api/core-postgres/projects/:projectId/campaigns/:campaignId/experiments` persists a plan using the current workspace revision.

Plans are stored in the existing project workspace document. No new database service, table, migration or paid infrastructure is introduced.

## Plan requirements

- A testable hypothesis of 20–1,000 characters.
- Two to eight distinct variants belonging to the selected campaign.
- Every selected variant must already have an `approved_for_production` review decision.
- The primary metric and guardrail metric must be distinct and supported by the campaign objective:
  - Awareness and engagement: CTR and CPM.
  - Traffic: CTR and CPC.
  - Sales, leads and app installs: CPA, ROAS and conversion rate.
- Minimum 1,000 impressions per variant, optional minimum click threshold, and a planned duration between 3 and 60 days.
- Optional USD planning ceiling, bounded to a positive value no greater than USD 1,000,000.

Allocation percentages are deterministic and sum to exactly 100%, including when the number of variants does not divide evenly into 100.

## Integrity and commercial safety

- Project membership and owner/editor write permissions are enforced by the existing campaign API.
- Workspace revision checks prevent stale writes.
- The pinned Creative DNA version and digest, approved variant specifications and reviewer event IDs are captured in the plan.
- A canonical plan digest makes repeated identical submissions idempotent.
- Plans are immutable draft records in this batch; execution is explicitly `not_started`.
- A budget ceiling is planning metadata only. It is not reserved, deducted, transmitted to an ad platform or treated as available spend.
- No provider calls, creative generation, credits, campaign publication, budget edits or ad-account changes occur.
- The decision rule requires evidence thresholds and guardrail review but does not claim statistical significance or causal impact.

## Verification

`npm run verify:campaign-experiment-planner` runs the campaign intelligence API test suite, including approval enforcement, equal allocation, pinned brand lineage, idempotent persistence, viewer read access, writer denial, metric compatibility, sample-size validation, budget validation and stale revision rejection.
