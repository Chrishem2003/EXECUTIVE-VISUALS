# Batch 321 — Shot Visual Signatures and Continuity Review

## Purpose

Extend scene segmentation with source-grounded, per-shot visual signal summaries so editors can review technical exposure and color changes across adjacent shots.

## Implementation

- Uses existing FFmpeg `signalstats` temporal samples (8 fps when that optional probe ran).
- Computes per-shot medians for frame-average luma, saturation and chroma channels, plus observed luma extrema.
- Cloud media probe collects bounded temporal signal samples when FFmpeg is available.
- Excludes a guard interval near shot boundaries to reduce cut contamination.
- Compares adjacent shot signatures and emits explicit luma, saturation and chroma deltas.
- Flags large differences as review cues; it does not label them as errors.
- Reports missing sample coverage separately instead of inventing signatures.
- Uses a sorted linear scan over samples and bounded segment counts from Batch 320.
- Timeline workspace displays shot-sampling and transition-review summary after scene analysis.
- Adds tests for transition deltas, missing evidence, cloud probe and report integration.

## Evidence boundaries

These signatures are global frame-average signal statistics, not pixel embeddings or semantic image understanding. They cannot identify characters, products, wardrobe, locations, objects or narrative continuity. A large transition may be intentional. The result is advisory review evidence only.

No provider calls, AI inference, customer-credit changes, new storage, database migrations, paid infrastructure, or production deployment.
