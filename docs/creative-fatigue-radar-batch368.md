# Creative Fatigue Radar — Batch 368

## Purpose

The Campaign Factory now includes a read-only Creative Fatigue Radar. It compares a variant's recent campaign performance with its earlier comparable performance and identifies directional deterioration worth human review.

## Route

`GET /api/core-postgres/projects/:projectId/campaigns/:campaignId/fatigue`

The route is project-scoped, read-only and available to authorized project readers. It does not mutate workspace data.

## Evidence rules

- Uses only imported campaign performance rows already associated with the selected campaign.
- Groups evidence by platform, variant and attribution window.
- Requires at least four non-overlapping, equal-length reporting periods.
- Compares the first two periods with the latest two periods.
- Requires at least 1,000 impressions in each comparison window.
- Excludes duplicate period imports, overlapping or unequal windows, and insufficient histories rather than silently double-counting them.
- Aggregates rows from the same source report and period; a second import for the same platform, variant and period invalidates that comparison group.

## Directional thresholds

The objective selects relevant metrics:

- Awareness and engagement: CTR decline of at least 15%, CPM increase of at least 20%.
- Traffic: CTR decline of at least 15%, CPC increase of at least 20%.
- Sales, leads and app installs: CPA increase of at least 20%, ROAS decline of at least 20%, conversion-rate decline of at least 20%.

A group is marked `high` when at least two thresholds trigger or any deterioration reaches 35%; `watch` when one threshold triggers; otherwise `stable`. These are triage labels, not statistical significance or proof of creative fatigue.

## Safety and commercial boundaries

The radar is an analytics aid. It does not change budgets, launch experiments, generate assets, reserve or deduct credits, call providers, edit ad accounts or publish campaigns. A human must review the evidence and decide whether to test a new creative.

The report explicitly discloses that audience, placement, budget, attribution and seasonality changes can explain performance movement. It cannot infer causation from aggregate CSV data.
