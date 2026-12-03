# Batch 326 — Campaign Performance Learning Ledger

## Purpose

Close the campaign feedback loop by recording creative-level outcomes and making paid-media metrics visible beside the campaign brief and brand system.

## Included

- Timeline-scoped performance records with creative, channel, reporting window, impressions, clicks, conversions, spend, revenue and source notes.
- Derived CTR, conversion rate, CPC, CPA, ROAS and revenue per thousand impressions.
- Aggregate spend, revenue, conversion and blended ROAS summaries.
- Small samples (<1,000 impressions or <30 clicks) are marked insufficient data rather than promoted as winners.
- Strict validation for date ranges, count relationships, non-negative monetary values, duplicate record IDs and bounded metadata.
- Malformed persisted rows are ignored before aggregation; at most 50 valid records are retained.
- Timeline workspace form and performance table with undo-aware persistence.
- Focused verification command: `npm run test:campaign-performance-ledger`.

## Evidence and financial boundaries

Performance entries are operator-entered. The panel does not connect to ad accounts, verify source exports, establish causal attribution, or deduplicate platform reporting. Compare equivalent attribution windows, audiences, placements and spend before interpreting differences. ROAS is revenue divided by ad spend; it is not contribution margin or profit. Fees, refunds, fulfillment, tax, production and AI provider costs are not included. No automatic budget changes or publishing actions occur.

No migrations, paid infrastructure, provider calls, credit reservations or production deployment.
