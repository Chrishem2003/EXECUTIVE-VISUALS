# Batch 314 — Policy-aware, explainable video edit routing

## Competitive rationale

Runway's Media Router announcement (23 July 2026) describes capability filtering, cost/quality/latency preferences, price ceilings, allow/deny lists, dry-run previews and explanations of routing choices. Executive Visuals needs these controls because a production platform must keep provider selection within the customer's budget and the operator's approved model policy.

## Implemented

- Adds exact `provider/model` allowlists and denylists to the existing video-edit route planner.
- Validates route identifiers, duplicates and list bounds.
- Applies policy filters before recommending a route.
- Makes the current optimization objective explicit: cost.
- Returns a structured `routeDecision` with status, reason code, selected route ID, hard cost ceiling, candidate counts and a human-readable explanation.
- Distinguishes no eligible route from a price-cap rejection and a candidate whose provider remains disabled.
- Explicitly labels the result as a dry run; it never submits provider requests, reserves credits or authorizes execution.
- Adds tests for allowlists, denylists, policy validation, cost caps, disabled provider state and execution safety.

## Honest capability boundary

Quality- and latency-optimized selection are deliberately rejected until Executive Visuals has a verified, versioned internal benchmark registry with reproducible test inputs, sample counts, freshness and measured results. The planner does not fabricate quality scores or latency measurements. Cost remains the only supported optimization objective in this batch.

## Safety boundary

Planning only. Existing registry capability checks and local non-settlement pricing estimates remain authoritative. Provider enablement, fresh quote, request-bound approval, spend reservation, worker readiness, private asset authorization and output verification are still required at execution time.

## Verification

`npm run verify:video-edit-route-planner`

CI typecheck, build, planner tests, product verification and all other required workflows must pass before merge.
