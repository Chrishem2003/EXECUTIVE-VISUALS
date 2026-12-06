# Batch 350 — Seedance reference-video count and preflight pricing guards

## Gap closed

The pricing estimator already accounted for the duration of source and reference videos, but did not independently validate how many reference-video assets were supplied. A duration-only cap cannot enforce provider request limits: a request could contain too many short reference clips and still pass the estimate.

## Implemented

- Adds an explicit optional `referenceVideoCount` pricing input.
- Validates that reference-video count is a non-negative safe integer.
- Full Seedance 2.5 accepts up to 10 reference videos for text/image requests and up to 9 additional reference videos for video-to-video (the source video occupies one provider slot).
- Seedance 2.5 Flash accepts up to 5 reference videos for text/image requests and up to 4 additional reference videos for video-to-video.
- Rejects reference-video count validation for models whose count contract is not verified.
- Preserves existing duration-based cost calculations, minimum charges and authoritative post-task settlement.
- Adds boundary tests for accepted maximums, one-over-limit rejection, both Seedance profiles, and unsupported models.

## Pricing behavior

Reference-video count is a request-validity guard, not an additional per-clip fee. Existing input/reference-video duration charges remain in force and remain capped according to the provider's published pricing contract. Estimates remain non-billable and are not settlement receipts.

## Provider evidence

The current Runway Dev input documentation specifies up to 10 video references for full Seedance 2.5 and 5 for Flash, with one slot reserved for the source video in video-to-video mode.

- https://docs.dev.runwayml.com/assets/inputs/
- https://dev.runwayml.com/learn/seedance-2-5-api
- https://dev.runwayml.com/endpoints/video_to_video?modelId=seedance2_5

## Release gate

This batch changes only pricing preflight validation and tests. It does not enable remote execution, modify credentials, reserve credits, deploy workers, alter hosted environment variables, run migrations, or deploy production. CI and review must pass before merge.
