# Executive Visuals — Runway provider rate-card supplement

**Checked:** 14 December 2026  
**Purpose:** Supplemental provider-cost examples for [the 90-day go-to-market and profit plan](GO-TO-MARKET-90-DAY-PLAN.md). This file is not a second marketing plan and does not change live prices or billing configuration.

## Current public Runway Dev rate examples

The official Runway Dev price sheet currently lists:

| Model | Resolution | Provider list price / second | Five-second provider cost |
|---|---:|---:|---:|
| Seedance 2.5 | 720p | $0.30 | $1.50 |
| Seedance 2.5 | 1080p | $0.68 | $3.40 |
| Seedance 2.5 | 4K | $1.10 | $5.50 |
| Kling 4.0 | 720p | $0.157 | $0.785 |
| Kling 4.0 | 1080p | $0.235 | $1.175 |

Runway Dev credits are listed at $0.01 each. These are public list-price examples, not Executive Visuals' negotiated or account-specific costs. Confirm the actual billing route, audio setting, input/reference-video charges, minimums, rounding and current rate before quoting a customer.

Sources, checked 14 December 2026:
- [Runway Dev live pricing](https://dev.runway.com/pricing)
- [Runway Dev API pricing guide](https://docs.dev.runwayml.com/guides/pricing/)
- [Runway Dev pricing explainer and volume examples](https://dev.runwayml.com/learn/ai-video-api-pricing)

## What the rate card means for quoting

At the 720p Seedance 2.5 list rate, a five-second output costs $1.50 before any other variable cost. With a 60% target gross margin, the minimum net usage price is:

`$1.50 / (1 - 0.60) = $3.75`

If the customer needs three billable takes to obtain one selected clip, provider cost becomes $4.50 and the same 60% margin floor becomes $11.25. The quote must account for each generation attempt that the provider bills, not only the final exported take.

For 1080p Seedance 2.5, the five-second provider cost alone is $3.40; the 60% gross-margin floor is $8.50 before rendering, storage, egress, payment fees, support or retries.

The general formula remains:

`minimum net price = total expected variable cost / (1 - target contribution margin)`

Include provider charges, input/reference media, expected retry exposure, transcoding/render compute, storage/egress, payment/FX fees and refunds/support reserves. If any component is unknown, do not silently price from provider cost alone.

## Required product behavior

- Quote the exact provider, model, duration, resolution, audio and reference-media envelope before submission.
- Reserve credits atomically; block requests with missing, stale or unverified price evidence.
- Require approval when a change in model/settings changes the quote.
- Settle from measured provider actuals and durable evidence; release unused reservations only after verified no-submission or cancellation.
- Report contribution margin by model, provider, customer, project and generation.
- Disable a model when its price evidence is stale, its actual charges cannot be reconciled, or its observed contribution margin falls below the configured floor.

## Subscription policy reminder

Use the subscription prices and customer segments in the main go-to-market plan. Keep the workspace subscription separate from variable generation spend. Do not promise unlimited premium video or a fixed cross-model credit equivalence. The proposed subscription allowance should remain a bounded provider-cost budget and should be recalibrated from actual customer usage before checkout is enabled.

This supplement is research and planning only. It does not authorize production deployment, live provider execution, a price change, billing migration, checkout activation or paid infrastructure.
