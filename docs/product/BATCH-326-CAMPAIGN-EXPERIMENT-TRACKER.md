# Batch 326 — Campaign Experiment and Performance Tracker

## Purpose

Connect creative concepts to measurable commercial outcomes without pretending that an ad-platform integration exists. Teams can allocate a bounded test budget across three concepts, record actual results and compare the observed funnel metrics.

## Included

- Creates a three-variant experiment from a saved campaign brief.
- Explicit total budget cap, per-concept allocation and currency (USD, UGX, EUR, GBP).
- Allocations are rounded down to whole minor currency units and cannot exceed the normalized cap.
- Primary comparison metric: CTR, conversion rate, CPA or ROAS.
- Configurable minimum impressions and conversions before comparison.
- Manual result entry for spend, impressions, clicks, conversions and attributed revenue.
- Validates non-negative values, clicks <= impressions, conversions <= clicks and spend <= variant budget.
- Calculates CTR, conversion rate, CPA and ROAS from entered values.
- Identifies a descriptive current leader only when the configured data threshold is met.
- Persists results and manual provenance on the timeline.
- Undo-aware UI integration and focused test command `npm run test:campaign-experiment`.

## Evidence boundaries

This is a manual measurement ledger. It is not connected to Meta, Google, TikTok or any ad network; it does not publish ads, spend media budget, ingest conversion pixels or independently verify attribution. A current leader is descriptive only and is not a statistically significant winner. Users must verify imported metrics and attribution.

No provider calls, generation credits, migrations, paid infrastructure, production deployment or automatic ad spend.
