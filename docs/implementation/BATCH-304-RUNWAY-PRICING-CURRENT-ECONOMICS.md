# Batch 304 — Runway provider pricing snapshot and margin guard

**Checked:** 2026-12-14  
**Source:** https://dev.runway.com/pricing and https://docs.dev.runway.com/guides/pricing/

## Verified published rates used by the current estimator

| Model | Output | Provider estimate |
|---|---:|---:|
| Seedance 2.5 | 1080p, 5 seconds | $3.40 |
| Seedance 2.5 | 4K, 5 seconds | $5.50 |
| Seedance 2.5 | 1080p, 5 seconds plus 5 seconds input video | $5.10 |
| Kling 4.0 | 1080p, 5 seconds | $1.18 |

Runway Dev uses 1 credit = $0.01. Seedance 2.5 is priced at 68 credits per output second at 1080p and 110 credits per output second at 4K. Input/reference video is separately charged at 34 credits per second at 1080p and 57 credits per second at 4K, subject to documented limits and minimums.

The Kling 4.0 promotional pricing ended 2026-11-30 UTC. The current 1080p list rate is 23.5 credits per second, rounded up at generation level; the five-second estimate is 118 credits.

## Commercial safety boundary

The estimator returns a published-price estimate, not an invoice, customer debit, or provider settlement receipt. The tests explicitly assert `billable: false` and `settlementEligible: false`. Customer credit markup, infrastructure reserve, retry reserve, payment fees and actual provider settlement remain separate financial controls.

Do not advertise a fixed number of generations per plan without considering model, resolution, duration, input/reference media and plan-specific credit allowance.

## Validation

Run:

```sh
node --test server/tests/runway-pricing-current-economics.test.mjs
npm run verify:commercial-economics
npm run build
```

This batch updates regression coverage and pricing evidence only. It does not call a provider, enable paid generation, change production settings or modify billing configuration.
