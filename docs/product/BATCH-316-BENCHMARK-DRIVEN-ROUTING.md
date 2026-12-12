# Batch 316 — Benchmark-driven quality and latency routing

## Competitive rationale

Runway's 2026 Media Router selects among models using explicit cost, quality and latency objectives, while its published evaluation demonstrates why the lowest-priced model is not necessarily the cheapest usable output. Executive Visuals now has an internal scorecard contract based on versioned human review, verified provider usage/settlement costs and measured latency. This batch connects those two layers without inventing benchmark evidence.

## Implemented

- Extends the video-edit route planner to accept cost, quality or latency as the optimization objective.
- Keeps cost as the default and preserves its existing local-price ordering.
- Requires an explicit benchmark ID, version, task category and task type for quality/latency routing.
- Matches evidence to the exact provider/model and exact pinned benchmark scope.
- Rejects duplicate matching scorecards, malformed scorecards, undersampled results, incomplete verified costs and scorecards without versioned human-reviewed quality evidence.
- Quality routing ranks by human-reviewed composite quality, then verified cost per usable output, then local estimated generation cost.
- Latency routing ranks by measured P95 latency, then human-reviewed quality, then verified cost per usable output.
- Candidates without an eligible scorecard for the requested scope are excluded with a specific reason.
- Adds tests for ranking, missing evidence, task-scope mismatch, duplicate entries, sample thresholds and execution safety.

## Evidence and freshness boundary

A caller must pin the intended benchmark ID and version. A scorecard from another task or version cannot influence the decision. The planner does not fetch benchmark records, infer freshness, create samples, or authenticate reviewer identities; those responsibilities belong to the future benchmark registry/ingestion service. Do not advance the pinned benchmark version until the benchmark owner has reviewed its evidence and freshness.

## Safety boundary

Planning only. No provider requests, credit reservations, timeline mutations, migrations, paid infrastructure or production deployment. Provider enablement, fresh request-bound quotes, customer approval, spend reservation, worker readiness and private output verification remain mandatory execution gates.

## Verification

`npm run verify:video-edit-route-planner`

All CI workflows, typecheck, build and product verification must pass before merge.
