# Batch 395 — ElevenLabs source-backed pricing and workflow quote preflight

This batch adds the audio billing dimensions to the existing immutable workflow
quote service. It does not add assumed or hard-coded provider prices.

## Billing dimensions

The provider estimator now supports three explicit ElevenLabs usage units:

- `characterBlocks`: one block per 1,000 Unicode code points for speech.
- `soundEffectSeconds`: generated sound-effect duration in seconds.
- `dubbingMinutes`: source duration rounded up to whole minutes.

The rate-card fields are `characterBlockMinor`, `soundEffectSecondMinor`
and `dubbingMinuteMinor`. Cards remain exact-provider/exact-model, USD-only,
source-fingerprinted, effective-dated and freshness-checked. Audio second-based
pricing evidence is accepted by the immutable financial quote service.

## Quote descriptors

`createNeonWorkflowElevenLabsQuoteConfiguration` describes:
- speech text and voice selection;
- bounded sound-effect prompt and duration;
- dubbing source asset, target language and conservative whole-minute source
  duration.

Connected text and asset inputs must be reconstructable from the immutable
workflow graph. Dynamic or unknown inputs fail closed rather than quoting a
different request.

The audio descriptor shares the existing `NEON_WORKFLOW_PROVIDER_RATE_CARDS_JSON`
catalogue and is composed into the Neon workflow quote service. The workflow
quote still requires a pre-existing matching provider-budget approval; the
quote service does not create approvals or spend credits.

## Dubbing duration verification

A quote must carry a source-duration upper bound. Before any provider POST, the
audio adapter resolves the tenant-scoped private source asset, requires a
server-probed duration, and rejects the request if the approved quote does not
cover that actual duration. Underestimated quotes cannot reach ElevenLabs.

## Release gating

The Neon runtime now reports audio execution ready only when the adapter,
source-backed quote path, workflow financial settlement resolver, Neon
migrations, private asset registry/storage, dispatch and worker release gates
are all ready. An absent or invalid audio rate card blocks execution.

No default rate cards are inserted by this batch. An administrator must
verify and attest the exact current model pricing and its source before enabling
paid audio generation.

## Safety

No provider rates were guessed, no provider calls were made, no paid generations
were submitted, and no hosted migration or deployment was performed.
