# Batch 479 — Campaign Shot Quality and Continuity Audit

## Purpose
Adds a deterministic, source-linked shot-level quality audit to campaign production blueprints. It scores declared production intent and turns gaps into concrete repair recommendations before expensive generation is considered.

## Scope
- Per-shot checks for prompt completeness, camera, framing, subject movement, sound direction, negative constraints and duration.
- Scene-purpose, proof/trust guidance and cross-scene continuity-lock checks.
- Duplicate prompt detection within a blueprint.
- Stable campaign, blueprint and input-digest lineage on every persisted report.
- Review findings are recommendations; no automatic prompt rewrite or media mutation occurs.

## Safety and limitations
- The audit reads blueprint metadata only. It does not inspect pixels, generated video, audio, factual claims or actual identity continuity.
- It never calls a provider, submits a generation job, reserves/deducts credits, renders media or publishes.
- A score is not a rights clearance or publication approval. Human review remains required.

## Verification
Run `node --experimental-strip-types --test server/tests/campaign-shot-quality-audit.test.mjs`.
