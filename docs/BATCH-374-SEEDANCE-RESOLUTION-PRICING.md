# Batch 374 — Resolution-aware Seedance 2.5 provider quotes

Checked against Runway Dev's official Seedance 2.5 API pricing page on 2026-12-06:
https://dev.runwayml.com/learn/seedance-2-5-api

## Exact rate-card dimensions

The generic workflow provider estimator now supports resolution-specific rate fields in `pricingDimensions`:

| Resolution | `videoSecond{resolution}Minor` | `referenceVideoSecond{resolution}Minor` |
|---|---:|---:|
| 480p | 20 cents/sec | 10 cents/sec |
| 720p | 30 cents/sec | 15 cents/sec |
| 1080p | 68 cents/sec | 34 cents/sec |
| 4K | 110 cents/sec | 57 cents/sec |

The minimum generation charge is 80 cents. Image and audio references are free under this published schedule. Video-reference billing is separate from output billing. The estimator continues to require a current, source-linked, exact-provider/model/USD rate card and persists the full evidence with the quote.

## Resolution selection

The estimator selects a rate from an explicit `quality`/`resolution` field or recognized horizontal/vertical dimensions in `ratio`/`aspectRatio`:
- 854:480 or 480:854 → 480p
- 1280:720 or 720:1280 → 720p
- 1920:1080 or 1080:1920 → 1080p
- 3840:2160 or 2160:3840 → 4K

If a rate card contains resolution-specific prices but the request does not identify a supported resolution, quoting fails closed. Existing non-resolution-specific rate cards remain compatible.

## Regression examples

For a five-second output plus five seconds of video references:
- 480p: $1.50
- 720p: $2.25
- 1080p: $5.10
- 4K: $8.35

These are provider-cost estimates, not customer selling prices. The protected commercial policy remains responsible for margin, operating overhead, fees and customer credit conversion.

## Scope and release boundary

This batch changes quote calculation and tests only. It does not create or modify a hosted provider rate card, enable a provider, submit a generation, spend provider credits, change customer balances, apply a database migration or deploy the application. An administrator must still enter and approve the exact source-linked rate card in the governed pricing catalogue before the provider can be enabled.
