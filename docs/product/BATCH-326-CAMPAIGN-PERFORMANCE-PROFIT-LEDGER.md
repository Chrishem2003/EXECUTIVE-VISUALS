# Batch 326 — Campaign Performance and Profit Ledger

## Purpose

Close the creative production loop with auditable campaign reporting: connect a saved creative variant to its attributed performance, ad spend and production cost.

## Included

- Timeline-scoped campaign performance snapshots for Meta, TikTok, YouTube, manual and other report sources.
- Variant and channel attribution, reporting period, source report row ID and attribution model/window.
- Currency-aware integer minor-unit money storage, including zero-decimal currencies such as UGX and JPY.
- Deduplication by platform source + source record ID when supplied.
- Bounded append-only-in-workflow ledger (500 snapshots maximum).
- Metrics: impressions, clicks, conversions, CTR, click-to-conversion rate, ad CPC, CPM, ad CPA, net ROAS, total-cost return, contribution profit and contribution margin.
- Aggregation is separated by campaign, source platform, currency, attribution model and attribution window.
- Production cost is included in contribution profit, not in advertising ROAS.
- Refunds may exceed current-period gross revenue because refunds can relate to earlier sales periods.
- Timeline workspace UI for recording report rows and viewing summaries.
- Focused unit tests and CI integration.

## Calculation definitions

- Net attributed revenue = gross attributed revenue − refunds.
- Tracked total cost = ad spend + production cost.
- Contribution profit = net attributed revenue − tracked total cost.
- Net ROAS = net attributed revenue ÷ ad spend.
- Ad CPA = ad spend ÷ conversions.
- Contribution margin = contribution profit ÷ net attributed revenue.

Undefined ratios are represented as null, not zero. Totals are never combined across different currencies or attribution configurations.

## Evidence and accounting boundaries

The ledger records manually supplied report values; it does not claim live Meta/TikTok/YouTube API connectivity. Platform attribution windows and conversion definitions differ, so source, model and window are preserved and grouped separately. Contribution profit excludes taxes, payment/platform fees, overhead and any costs not entered. Imported data must be reconciled against the originating platform and accounting records.

No provider generation, credit deductions, database migrations, new storage, paid infrastructure or production deployment.
