# Series Shot Readiness Audit — Batch 309

## Why
Cinema Studio and modern video tools increasingly expose camera, lens, reference, motion and multi-shot controls. Executive Visuals should make shot quality actionable before a customer commits to generation credits.

## Delivered
- Deterministic shot-level readiness score and episode rollups.
- Detects scaffold prompts, thin prompts, missing camera/framing/movement/lens direction.
- Enforces the existing 30-second maximum clip planning contract.
- Detects stale Story Bible links and linked continuity records without visual references.
- Surfaces blocker/warning/information counts and human-review readiness inside Series Producer.
- Six automated test scenarios.

## Score
A shot is counted ready when its prompt is actionable, camera and framing are specified, and the completeness score reaches 85/100. Episode readiness is the percentage of shots meeting that threshold. The series can enter human production review only when at least one shot exists, there are no blockers, and at least 75% of shots meet the readiness threshold.

## Accuracy and safety
This is a deterministic planning audit, not a visual similarity model, provider compatibility guarantee, cost quote, generation approval or publication approval. It does not submit jobs, reserve credits, render media or publish content. Provider-specific duration/resolution constraints must be validated by the selected provider adapter at execution time.
