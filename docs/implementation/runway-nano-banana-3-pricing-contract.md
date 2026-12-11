# Runway Nano Banana 3 pricing contract

**Status:** published generation pricing and capability metadata verified; execution adapter intentionally not enabled.

**Source of truth:** [Runway Dev changelog, December 8, 2026](https://docs.dev.runwayml.com/changelog/) and [Runway Dev pricing](https://docs.dev.runwayml.com/guides/pricing/).

## Published credit schedule

| Output tier | Credits per image |
|---|---:|
| 1K | 4 |
| 2K | 6 |
| 4K | 12 |
| 8K | 35 |

The published schedule is multiplied by `outputCount` (1–4). Nano Banana 3 accepts prompts up to 45,000 characters and up to 14 reference images; reference images and `thinkingLevel` do not add a published surcharge. `thinkingLevel` is `minimal`, `medium` (default), or `high`. The `ratio` is the exact output pixel width:height, not a conventional aspect-ratio token (for example, `1344:756` at 1K).

Runway credits are priced at USD $0.01 per credit. The estimator returns a non-billable estimate only; it never creates a provider reservation or settlement entry.

## Deliberately excluded

No Nano Banana 3-specific published price was found for separate layer decomposition, image upscaling, masked editing, or SVG design in the cited model documentation. These are not represented as Nano Banana 3 operations or assigned invented prices. Other Runway models may expose related capabilities under their own documented model identifiers and rate cards.

## Release boundary

The model catalog entry is marked `pricing_verified_adapter_pending` and `executable: false`. This commit does not implement provider submission, task polling, private image ingestion, webhook reconciliation, or realized-cost settlement. Those operations must be added with a versioned adapter and exact task lifecycle tests before enabling generation.

No provider request, paid generation, credential change, storage write, database migration, worker deployment, or production change was performed.
