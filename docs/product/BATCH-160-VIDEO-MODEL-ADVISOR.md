# Batch 160 — Evidence-based multi-model video advisor

## User workflow

The Video Studio exposes **Compare compatible models & verified cost** next to the governed generation form. The creator enters a prompt, duration, aspect ratio, resolution, optional first-frame reference and rights confirmation, then asks the advisor to compare configured routes.

The result panel groups priced candidates by currency, sorts each currency group by the lowest verified estimate, explains blocked routes, and lets the creator apply a model to the generation form. Applying a model does not submit a generation job.

## API

Authenticated endpoint:

`POST /api/video-model-advisor`

Example request:

```json
{
  "request": {
    "prompt": "A premium product reveal with controlled camera movement.",
    "durationSeconds": 8,
    "aspectRatio": "16:9",
    "resolution": "720p",
    "audioMode": "none",
    "referenceImageCount": 0,
    "rightsConfirmed": true
  },
  "preferredProvider": "runway"
}
```

Optional budget fields must be supplied together:
- `maxBudget`: non-negative numeric amount
- `budgetCurrency`: explicit three-letter currency code

The advisor evaluates configured provider records and only includes models whose adapter reports both `available=true` and `executionVerified=true`. A provider must be ready. FAL uses the configured exact model and its provider-level capability profile when no per-model list is published; Runway and Luma use their allowlisted model profiles.

## Ranking and evidence boundaries

1. Run the existing video-shot technical preflight for each candidate.
2. Obtain the existing source-attributed estimate for the exact provider/model/duration/resolution/audio/reference combination.
3. Exclude technically blocked or unpriced options from recommendations.
4. Apply an optional budget only in its named currency.
5. Rank lowest verified cost first within each currency. A preferred provider is only a deterministic tie-breaker.
6. Never compare amounts across currencies or invent quality, speed, reliability or latency scores.

Pricing evidence is returned with each candidate. Expired or missing rate cards do not produce an estimate. A result is a planning quote, not a reservation of provider pricing.

## Safety

- The endpoint is authenticated and rate-limited.
- Explicit rights confirmation is required.
- The advisor is read-only: no provider call, generation job, storage write, credit deduction or payment occurs.
- Model selection only updates the form. The existing human approval and generation submission workflow remains in force.
- The UI currently compares new video generation. Source-video edit and reframe comparison remain operation-specific and are intentionally blocked from this general generation advisor until their distinct provider contracts are evaluated.

## Verification

`npm run verify:video-model-advisor`

Includes pure ranking tests and an authenticated HTTP API integration test. The standard Quality checks workflow also runs the suite, TypeScript, build, campaign delivery checks, tenant-isolation checks and worker release-gate checks.
