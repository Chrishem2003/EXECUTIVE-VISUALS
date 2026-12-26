# Batch 382 — unambiguous campaign test comparators

## Problem
The next-test planner required a unique rank-1 observed leader, but selected the first eligible rank-2 variant when several variants shared second place. That made the recommendation depend on input ordering and could hide a tied comparison cohort.

## Delivered
- Require exactly one eligible rank-2 comparator before creating a follow-up hypothesis.
- Withhold cohorts with tied second-place variants using the explicit reason `unique_ranked_comparator_required`.
- Preserve the existing `ranked_comparator_required` reason when no eligible rank-2 comparator exists.
- Add a regression test proving tied second-place variants cannot produce recommendations.

## Safety and product behavior
This remains a read-only, deterministic planning operation. It does not create experiments, generate assets, call providers, reserve or deduct credits, change budgets, or publish campaigns. Ambiguous evidence is withheld for human review rather than silently selecting a comparator.

## Verification
```sh
node --test server/tests/campaign-next-test-planner.test.mjs server/tests/campaign-variant-performance-ranking-api.test.mjs server/tests/campaign-variant-performance-ranking-ui-contract.test.mjs
npm run verify:campaign-variant-performance-ranking
npm run typecheck
npm run build
```

Exact-head CI is required before the batch is considered verified. The branch is stacked on Batch 381; no production deployment, migration, paid infrastructure, or live campaign action is included.
