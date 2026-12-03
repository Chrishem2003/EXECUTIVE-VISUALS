# Batch 328 — Creative Experiment Intelligence

## Purpose

Turn campaign performance snapshots into disciplined creative A/B comparisons without presenting weak or observational data as causal proof.

## Included

- Saved experiment hypothesis, tested variable, control/treatment variant IDs and reporting window.
- Strict comparison matching: campaign, source, currency, attribution model/window and exact date range.
- Two-proportion z-test for CTR and click-to-conversion rates only.
- 95% confidence threshold, p-value and approximate confidence interval for the difference.
- Wilson intervals for each rate.
- Minimum sample gates: at least 1,000 impressions per arm for CTR or 100 clicks per arm for click-to-conversion, plus at least five successes and failures per arm.
- Explicit confirmation required for randomized non-overlapping audiences and one-variable isolation before inferential rate analysis is shown.
- Financial metrics (net ROAS, ad CPA and contribution profit) are directional comparisons only; no significance claim is made without underlying variance data.
- Warnings for short reporting windows, unverified audience design, multiple comparisons and source attribution limitations.
- Timeline-persisted analysis, undo-aware save and CI coverage.

## Method and limitations

The proportion test is an approximate two-sided pooled z-test at 95% confidence; the difference interval uses an unpooled normal approximation. This is not the same methodology as platform-native experiment engines. It does not estimate statistical power, adjust for repeated peeking or multiple comparisons, verify randomization, or detect audience overlap. The minimum sample gates are guardrails, not a guarantee of adequate power.

Meta and TikTok recommend controlled split tests with non-overlapping audience groups and one isolated test variable. TikTok recommends at least seven days and adequate test power; Google Ads guidance emphasizes longer periods to account for weekly cycles. Use the native platform experiment tools for authoritative results.

## Evidence boundaries

Imported aggregate rows are compared as supplied. The system cannot prove causality, validate conversion tracking or attribution, or automatically increase budgets. No automatic optimization or publishing occurs.

No provider calls, credit usage, database migrations, new storage, paid infrastructure or production deployment.

## Research references

- TikTok Split Test Best Practices: https://ads.tiktok.com/resources/help/article/split-test-best-practices
- TikTok About Split Testing: https://ads.tiktok.com/resources/help/article/split-testing?lang=en
- Meta A/B Testing: https://business.facebook.com/business/measurement/ab-testing
- Google Ads statistical methodology: https://support.google.com/google-ads/answer/9232676?hl=en
