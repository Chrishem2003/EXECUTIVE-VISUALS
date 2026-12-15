# Campaign Performance-to-Creative Experiment Planner — Batch 03

Connects actual imported campaign metrics to a controlled next-test plan inside Campaign Factory.

## What it does
- Uses campaign-level rows from the existing validated CSV import.
- Lets an operator set CTR and ROAS targets plus minimum impression/click thresholds.
- Distinguishes insufficient sample, low click volume, below-target CTR, missing conversion/revenue reporting, zero reported conversions, below-target ROAS and at/above-target ROAS.
- Produces a control, one-variable challenger, primary readout and guardrails for each campaign.
- Keeps current creative as the control and recommends checking landing-page/measurement issues before blaming creative.
- Clearly distinguishes reported ROAS from contribution profit.

## Boundaries
This is a deterministic decision-support planner, not an AI prediction or causal diagnosis. It does not connect ad accounts, change budgets, submit provider jobs, spend credits, publish campaigns or save imported report data. The report remains browser-session-only, consistent with the existing CSV importer.

## Verification
- `npm run verify:campaign-experiment-plan`
- `npm run typecheck`
- `npm run build`
- Full product CI on the exact pull-request head.
