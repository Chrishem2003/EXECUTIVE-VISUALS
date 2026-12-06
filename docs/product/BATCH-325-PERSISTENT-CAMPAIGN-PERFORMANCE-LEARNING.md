# Batch 325 — Persistent campaign performance learning

## Customer outcome

Campaign Factory now compares a new imported or saved platform report with the previous distinct project snapshot. Customers can inspect how media spend, delivery, click-through rate, conversions, attributed revenue, ROAS and CPA changed across reporting periods, and see matched campaign-level changes.

## Comparison rules

- Uses immutable project campaign-pack revisions already stored by the existing persistence adapter.
- Selects the prior distinct report by revision and capture time.
- Matches campaigns by stable platform campaign ID first, then normalized campaign name.
- Requires both reports to use the same explicit currency.
- Withholds numeric comparisons when currencies are missing/different or reporting windows overlap.
- Missing metrics and zero-baseline percentage changes remain unavailable rather than being fabricated.
- Does not merge different currencies or imply contribution profit from ROAS.

## Customer experience

The Campaign Factory performance panel includes a responsive project-memory section showing the previous/current period, metric deltas, matched campaigns and bounded observations. It works with an unsaved current CSV import as well as a persisted report revision.

## Safety and commercial boundaries

The learning panel is descriptive, not causal. It does not change ad budgets, call ad accounts, publish creative, spend generation credits or forecast guaranteed results. Recommendations retain attribution, sample-quality and contribution-margin caveats.

## Verification

- `npm run verify:campaign-performance-learning`
- `npm run verify:campaign-performance-import`
- `npm run verify:campaign-experiment-plan`
- Typecheck, production build and full product verification.
