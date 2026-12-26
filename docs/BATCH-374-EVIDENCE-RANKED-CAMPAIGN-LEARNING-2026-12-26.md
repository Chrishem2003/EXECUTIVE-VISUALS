# Batch 374 — Evidence-ranked campaign learning

**Status:** implementation draft; exact-head CI and staging acceptance required.  
**Base:** Batch 373 margin-aware campaign routing.  
**Safety:** read-only analytics. No provider calls, credit reservations/deductions, budget changes, ad-account writes or publishing.

## Customer outcome

Campaign Factory can now surface observed variant leaders without comparing incompatible evidence or presenting weak data as a winner.

The ranking is derived from the existing campaign intelligence workspace reports and existing campaign variants. It does not introduce a new analytics store, event pipeline, ad connector or billing system.

## Ranking contract

- Comparisons are isolated to one persisted report, platform, exact reporting period and attribution window.
- Rows must resolve to variants belonging to the campaign and contain valid non-negative metrics and denominator-consistent clicks.
- Objective-aligned primary metrics:
  - Awareness and engagement: CTR, higher is better.
  - Traffic: CPC, lower is better.
  - Leads and app installs: CPA, lower is better.
  - Sales: ROAS, higher is better.
- Directional sample gates:
  - Awareness, engagement and traffic: at least 1,000 impressions and 30 clicks for each compared variant.
  - Sales, leads and app installs: at least 1,000 impressions, 30 clicks and 5 conversions.
  - Stronger directional evidence requires at least 10,000 impressions and 100 clicks, plus 30 conversions for conversion objectives.
- Ties share the same rank. A cohort with duplicate variant rows, one variant, insufficient samples or unavailable objective metrics is not ranked.
- Output includes source report, period, platform, attribution window, per-variant denominators, objective metric, evidence level, exclusion reasons and caveats.

These sample thresholds are screening rules, not statistical significance tests, confidence intervals or causal attribution. The API uses the term `observed_leader`, never a guaranteed winner. Human review and contribution-margin checks remain mandatory.

## API

- `GET /api/core-postgres/projects/:projectId/campaigns/:campaignId/ranking` returns derived, read-only ranking cohorts.
- Existing `GET .../insights` also includes `rankings` so current Campaign Factory consumers can adopt the additional evidence without another data source.
- All reports are read from the authenticated project's existing workspace document and are filtered to the requested campaign.
- Campaign Factory now exposes a per-campaign **Rank variants** action and a responsive evidence table showing observed rank, primary metric, impression/click/conversion sample sizes, evidence level and exclusion reason. Refreshing the project clears cached rankings so newly imported reports cannot leave stale observations on screen.

## Verification

- Unit tests cover objective metric selection, comparable cohort isolation, low sample sizes, single eligible variants, duplicate rows, ties, corrupt data and unknown variants.
- The parent Batch 373 quality workflow exposed an expired FFmpeg-Builds release asset URL (HTTP 404) before build/test execution. The pinned CI bootstrap now targets the published 24 December 2026 Linux x86_64 GPL asset and verifies its GitHub-published SHA-256 (`dbd32e923aa6ff0b811efe31cf69afbf70b17ab41cf2586a4a422059a24b566d`) before installing ffmpeg/ffprobe. No unverified binary or floating latest URL is used.
- API tests cover persistence-backed retrieval, read-only behavior and workspace revision stability.
- The existing import schema and campaign performance learning remain unchanged.

## Not included

No Meta/TikTok/Google account integration, pixel/event collection, statistical A/B significance engine, budget automation, campaign publishing or new paid infrastructure. These require separate provider contracts, privacy review and acceptance evidence.

## Rollout

Draft PR only. Do not merge or enable automatic actions until exact-head CI, campaign API tenant authorization tests and staging persistence/reopen checks pass.
