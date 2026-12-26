# Batch 381 — evidence-guided campaign next-test planner

## Competitive problem
AI creative platforms increasingly compete on campaign-scale production, reusable brand context, model routing and large creative-variant sets. A generator alone is not a durable differentiator. Executive Visuals needs to help teams turn campaign evidence into the next controlled creative decision while avoiding unsupported performance claims.

## Customer outcome
Campaign Factory can now turn its existing evidence-ranked variant cohorts into a small, explicit set of one-dimension follow-up test hypotheses.

## Implementation
- Add `buildCampaignNextTestPlan`, a deterministic read-only planner.
- Only use a cohort already ranked by the existing campaign performance ranking engine.
- Require exactly one eligible observed leader and at least one eligible rank-2 comparator.
- Compare only supported creative dimensions: hooks, offers, CTAs, locales, durations and aspect ratios.
- Emit one hypothesis per observed difference, changing only that creative dimension.
- Include source report, platform, period, attribution window, compared variants, observed values, metric difference and evidence counts.
- Bound output to 20 recommendations and withheld reasons to 100.
- Add authenticated project-scoped `GET /campaigns/:campaignId/next-tests` endpoint.
- Add a Campaign Factory "Plan next tests" action and human-readable review cards.
- Include unit, API and UI contract tests in the existing campaign variant ranking quality gate.

## Safety and scientific limits
- This is observational evidence, not causal inference or statistical significance.
- Tied leaders, insufficient cohorts and missing comparators are withheld.
- No automatic variant creation, experiment creation, budget changes, provider calls, credit reservations/deductions, or publishing.
- Every recommendation explicitly requires human review and a controlled follow-up experiment.
- Existing project access checks apply to the new read-only endpoint.

## Verification
Run:
```sh
node --test server/tests/campaign-next-test-planner.test.mjs server/tests/campaign-variant-performance-ranking-api.test.mjs server/tests/campaign-variant-performance-ranking-ui-contract.test.mjs
npm run verify:campaign-variant-performance-ranking
npm run typecheck
npm run build
```

Exact-head GitHub CI is required before this batch is considered verified.

## Research context
The product direction responds to market movement toward campaign-scale workflows: Runway's agentic multi-shot creative production and reusable Brand Kits, and Higgsfield's product-page-to-campaign workflow and automated creative variation. Executive Visuals differentiates this batch through evidence-bounded follow-up hypotheses connected to existing campaign performance and governance records, rather than simply producing more variants.

## Rollout
Draft PR stacked on Batch 380. No production deployment, migrations, provider account connections, paid infrastructure or live campaign actions are included.
