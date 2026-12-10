# Batch 311 — Cinematic Camera Grammar & Shot Design

## Product outcome
The model-backed storyboard now carries a structured camera plan for each shot, and the customer-facing storyboard editor exposes those choices as editable fields before any provider request.

## Per-shot direction
- Camera body / acquisition format
- Lens and focal length
- Aperture
- Camera height
- Focus target
- Depth of field
- Composition
- Camera movement path
- Lighting setup
- Color grade

Existing framing, angle, movement, action, still-image prompt, motion prompt, continuity, proof reference, transition and duration remain part of the shot plan.

## Production handoff
The model-backed storyboard compiler requests provider-neutral camera grammar. The reviewed storyboard-to-generation adapter carries those fields into the final per-shot prompt, so the direction is not lost between planning and preflight.

The new deterministic coverage audit shows which camera fields are present per shot and overall. It is a completeness signal for the director, not a claim of visual inspection, artistic quality, or provider adherence. Human review remains required before budget approval and generation.

## Safety and cost boundaries
- Storyboard compilation remains text-only.
- No image or video provider is called by this feature.
- The audit does not spend credits or submit jobs.
- Existing rights checks, budget quote, approval and durable queue gates remain in force.
- Camera details are descriptive production guidance; the selected provider may not support every physical camera control.

## Verification
- Ten focused camera-coverage tests.
- Storyboard compiler tests cover camera metadata normalization and prompt schema.
- Model storyboard generation tests verify camera direction is carried into provider-neutral prompts.
- Included in product verification batch 05.
