# Batch 315 — Evidence-backed model benchmark scorecards

## Competitive rationale

Runway's published 2026 model-router evaluation shows why lowest generation price is not the same as lowest cost per usable output. Its benchmark framework evaluates representative prompt categories, human-usable quality, provider cost and model choice. Executive Visuals needs its own workload-specific evidence, not borrowed provider leaderboard scores.

## Implemented

- Adds a deterministic model benchmark scorecard aggregator.
- Segments evidence by benchmark version, task category, task type and exact provider/model.
- Requires unique attempt IDs and measured end-to-end latency for every attempt.
- Requires independently traceable provider usage or settlement cost evidence for every attempt; estimates and list prices are not accepted as actual spend.
- Requires a versioned human review for every successful output, with five explicit 1–5 dimensions: prompt adherence, visual quality, motion quality, temporal consistency and controllability.
- Keeps failed/timed-out/cancelled attempts in the denominator and includes their evidenced costs.
- Calculates usable-output rate and a 95% Wilson confidence interval.
- Calculates per-dimension human-rating means, p50/p95 latency, total verified cost and cost per human-approved usable output.
- Requires a minimum sample size (default 20), complete cost evidence, complete human review and at least one usable result before routing-readiness can be true.
- Exposes explicit reasons when evidence is insufficient.

## Safety and evidence boundary

This is an aggregator, not a benchmark execution runner or visual judge. It does not call providers, fetch invoices, infer visual quality, accept model self-grades, or mutate routing policies. Cost references must be reconciled by a trusted upstream service. Human reviewers and rubric versioning must be authenticated by the calling workflow. Confidence intervals describe the observed benchmark sample and are not a guarantee of production outcomes.

## Verification

`npm run verify:model-benchmark-scorecard`

All CI, typecheck, build and product verification checks must pass before merge.
