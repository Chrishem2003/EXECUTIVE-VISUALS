# Campaign Intelligence API (Batch 366)

Batch 366 adds a persistent campaign operating layer to the isolated PostgreSQL project workspace. All campaign state is stored in the existing actor-scoped project workspace document; this batch introduces no database migration and does not change production infrastructure.

## Safety and permissions

- Every route is scoped to an authenticated project actor.
- Campaign creation and variant-matrix writes require project owner or editor access.
- Review decisions require the same workspace write permission and append a reviewer-attributed event.
- Only the project owner can approve a reusable performance learning.
- A campaign must pin an already approved Creative DNA version by version number and digest.
- Variant source asset IDs must exist in the pinned Creative DNA profile's approved asset references.
- Variant creation is specification-only. It does not call a provider, reserve credits, generate media, change spend caps, or publish ads.
- The campaign export endpoint produces a JSON handoff pack with the pinned brand snapshot, variant/review lineage, normalized source performance rows and insights; it is marked `not_published`.

## Routes

All routes are under `/api/core-postgres/projects/:projectId/campaigns`.

| Method | Path | Purpose |
|---|---|---|
| GET | `/campaigns` | List campaign summaries, approved learnings and recent insights |
| POST | `/campaigns` | Create a campaign pinned to an approved Creative DNA version |
| POST | `/campaigns/:campaignId/variants` | Persist a bounded Cartesian variant matrix |
| POST | `/campaigns/:campaignId/reviews` | Append an approval/rejection decision for a variant |
| POST | `/campaigns/:campaignId/performance/import` | Import and analyze a platform CSV report |
| GET | `/campaigns/:campaignId/insights` | Read campaign reports and evidence-qualified learnings |
| POST | `/campaigns/:campaignId/insights/:insightId/approve` | Owner-approve a reusable learning |
| GET | `/campaigns/:campaignId/export` | Export a version-pinned JSON handoff pack |

Every write must include the last observed `expectedWorkspaceRevision`. A stale revision returns HTTP 409; reload before retrying.

## Performance CSV schema

The first row must contain these exact headers, in this order:

```csv
platform,campaign_id,variant_id,report_start,report_end,attribution_window_days,impressions,clicks,spend_usd,conversions,revenue_usd
```

Supported platform values: `meta`, `instagram`, `facebook`, `tiktok`, `youtube`, `google`, `linkedin`, `snapchat`, `pinterest`, `other`.

Dates use `YYYY-MM-DD`. Attribution window is 1–365 days. Impressions, clicks and conversions are non-negative integer counts; clicks cannot exceed impressions. Spend and revenue are non-negative USD amounts. Each row must identify a campaign and variant that already exist in the selected project.

The importer calculates CTR, CPC, CPM, conversion rate, CPA and ROAS only when their denominators exist. Sales, leads and app-install learnings require a minimum conversion sample before reaching medium confidence. Confidence is a screening heuristic, not statistical significance. All insights retain an observational / non-causal caveat and require owner approval before they can be reused.

## Limits

- 200 campaigns per project.
- 100 variants per matrix request and 500 persisted variants per campaign.
- 50 campaigns returned in the campaign-list view.
- 500 CSV data rows and 512 KB per import; 25 persisted reports per project.
- 30 approved source asset references per variant request.
- 500 recent insights and 1,000 approved learnings returned by the list view; 2,500 persisted insights and 500 approved learnings per project.
