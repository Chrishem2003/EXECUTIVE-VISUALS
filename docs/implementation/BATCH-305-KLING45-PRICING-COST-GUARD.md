# Batch 305 — Kling 4.5 current provider pricing and margin guard

**Pricing snapshot date:** 2026-12-14 UTC  
**Official sources:** https://dev.runway.com/pricing and https://docs.dev.runwayml.com/changelog/

## Verified rate card

Runway Dev lists Kling 4.5 (kling_4_5) at:
- 480p draft: 6.6 credits per output second.
- 1080p direct or enhanced: 24.6 credits per output second.
- 1 credit = USD $0.01.
- Generation duration: 3–45 seconds; automatic duration reserves 30 seconds by default.
- Native audio is included. Video-to-video is not supported.

Credits are rounded up to the next whole credit. A 5-second estimate is 33 credits ($0.33) at 480p or 123 credits ($1.23) at 1080p. These are provider estimates, not customer debits or actual settlement receipts.

## Implementation

The dated estimator now:
- recognizes kling_4_5 as a distinct model;
- uses the 480p and 1080p rate tiers only;
- enforces the 3–45 second duration range and provider-recognized automatic duration (30-second reservation default);
- verifies a Kling 4.5 draft task is succeeded and no older than 14 days before creating the paid 1080p enhancement task;
- reserves 30 seconds for automatic duration;
- rejects video-to-video, reference audio and more than two image frames;
- refuses dates before the model's 2026-12-14 release;
- continues returning billable: false and settlementEligible: false.

## Profitability implications

Use 480p previews for prompt iteration and only charge for 1080p enhancement after a fresh, explicit cost quote and user approval. A draft and its enhancement are separate provider operations and must be budgeted separately. Do not promise a fixed number of premium outputs per subscription tier without model, duration and resolution-aware credit accounting.

## Validation

    node --test server/tests/runway-video-pricing.test.mjs
    node --test server/tests/runway-pricing-current-economics.test.mjs
    npm run verify:commercial-economics
    npm run build

No provider API call, paid generation, billing activation, migration or deployment is performed by this batch.


The server-side provider catalog and Studio model picker now expose the Kling 4.5 contract while the remote model remains disabled until the governed worker, budget reservation, durable execution and private-output gates are separately accepted.
