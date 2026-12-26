# Batch 383 — direction-aware campaign evidence

## Problem
Campaign next-test recommendations compare a ranked leader and comparator. The percentage delta previously used the same subtraction order for every metric. That made a better lower-is-better metric (for example cost per acquisition) appear as a negative change. The planner also allowed a recommendation when its primary metric was missing or invalid, even though the recommendation is presented as evidence-guided.

## Delivered
- Require a supported primary metric direction: `higher` or `lower`.
- Require finite, non-negative primary metric values for both the observed leader and its unique second-place comparator.
- Calculate direction-adjusted percentage improvement so positive values consistently mean better performance.
- Omit the percentage when the comparator baseline is zero rather than divide by zero or invent a value.
- Withhold recommendations with explicit reasons when metric evidence or direction is unusable.
- Add tests for lower-is-better metrics, missing/non-finite metrics, unsupported direction and zero baselines.
- Remove a duplicated tied-comparator regression test from the preceding batch's test file.

## Safety
This remains advisory and read-only. It does not assert causal lift or statistical significance, create experiments, generate media, call providers, reserve/deduct credits, change budgets or publish campaigns. Existing human review and controlled-experiment requirements remain.

## Verification
```sh
node --test server/tests/campaign-next-test-planner.test.mjs server/tests/campaign-variant-performance-ranking-api.test.mjs server/tests/campaign-variant-performance-ranking-ui-contract.test.mjs
npm run verify:campaign-variant-performance-ranking
npm run typecheck
npm run build
```

Exact-head CI must pass before this batch is considered verified. Draft PR stacked on Batch 382. No migrations, staging writes, production changes, provider calls, paid infrastructure or deployments.
