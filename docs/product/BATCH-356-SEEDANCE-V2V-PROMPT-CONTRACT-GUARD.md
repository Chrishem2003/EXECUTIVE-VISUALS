# Batch 356 — Seedance video-to-video prompt contract guard

## Gap closed

The shared durable video adapter accepts multi-shot prompt arrays for selected model families. Its generic validation allowed a non-empty `multiPrompt` array to substitute for a missing scalar prompt. The Seedance video-to-video branch subsequently called `input.prompt.trim()`, producing an uncontrolled TypeError instead of a clear validation response.

## Implemented

- Explicitly reject `multiPrompt` for Seedance 2.5 and Seedance 2.5 Flash video-to-video.
- Require one non-empty scalar prompt for Seedance reference, edit and extend operations.
- Return the adapter's stable `RUNWAY_INPUT_INVALID` error before any provider request.
- Add regression tests for both Seedance profiles using multi-shot arrays without scalar prompts.
- Assert that invalid requests do not call the provider.

## Scope and safety

- Does not change supported Seedance modes, provider limits, pricing, asset authorization, queue behavior or settlement.
- Does not change multi-shot support for other verified model families.
- No credentials, hosted environment variables, provider spending, migrations, paid infrastructure or production deployment changed.
- Existing remote-execution and private-ingestion gates remain mandatory.

## Release gate

CI and review required before merge.
