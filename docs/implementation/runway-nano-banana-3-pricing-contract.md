# Runway Nano Banana 3 pricing contract

**Status:** pricing and capability metadata verified; execution adapter intentionally not enabled.

**Source of truth:** [Runway Dev changelog](https://docs.dev.runwayml.com/changelog/), entries dated December 8 and December 11, 2026.

## Published credit schedule

| Operation | Resolution | Credits |
|---|---:|---:|
| Nano Banana 3 image | 1K | 4 |
| Nano Banana 3 image | 2K | 6 |
| Nano Banana 3 image | 4K | 12 |
| Nano Banana 3 image | 8K | 35 |
| Mask edit | 1K | 4 |
| Editable SVG design | 1K or 2K | 24 |
| Layers decomposition | Source image | 24 |
| Upscale | 2K | 6 |
| Upscale | 4K | 12 |
| Upscale | 8K | 35 |

Standard generation supports up to 14 reference images and 1–4 outputs. The ratio input is a pixel width:height value, not a conventional aspect-ratio token. Mask edits are fixed at 1K. SVG output is limited to 1K and 2K. Upscaling requires the source to be smaller than the requested output.

Runway credits are priced at USD $0.01 per credit. The estimator returns a non-billable estimate only; it never creates a provider reservation or settlement entry.

## Release boundary

The model catalog entries are deliberately marked pricing_verified_adapter_pending and executable: false. This commit does not implement provider submission, task polling, asset ingestion, webhook reconciliation, or realized-cost settlement. Those operations must be added with a versioned adapter and exact task lifecycle tests before enabling generation.

No provider request, paid generation, credential change, storage write, database migration, worker deployment, or production change was performed.