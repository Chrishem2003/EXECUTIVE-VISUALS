# Batch 406 — source-bound actual-cost reconciliation for audio providers

## Delivered

The shared Neon workflow provider actual-cost resolver previously normalized every actual receipt into `outputVideoSeconds`. That was correct for the first video adapters but incompatible with the audio billing dimensions already supported by the immutable rate-card estimator.

This batch makes actual-cost reconciliation consume the authoritative billable dimensions from the provider task receipt, filtered to the shared rate-card schema:

- ElevenLabs speech: `characterCount` against `characterBlockMinor`.
- ElevenLabs sound effects: `audioMinutes` against `audioMinuteMinor`.
- ElevenLabs dubbing: `audioMinutes` against `audioMinuteMinor`.
- Existing video adapters that report `durationSeconds` retain their compatibility mapping to `outputVideoSeconds`.

## Financial invariants

- Actual usage is priced against the exact approved `rateCardSnapshot`; the resolver never substitutes a newer live card.
- Actual provider task identity remains mandatory.
- Actual cost above the approved provider reservation fails closed.
- Missing or unsupported billable usage dimensions fail closed rather than becoming zero-cost evidence.
- Customer credits are still settled by the existing durable workflow financial finalizer; this change only calculates the independently evidenced provider actual cost.

## Regression coverage

Adds tests for:
- 1,500 TTS characters at an illustrative 8 minor-unit / 1,000-character rate.
- 0.5 sound-effect minutes at an illustrative 12 minor-unit / minute rate.
- 1.5 dubbing minutes at an illustrative 220 minor-unit / minute rate.
- Provider reservation ceiling enforcement for all three operation families.
- Rejection of receipts that omit a supported billable usage dimension.
- Existing video duration-based actual-cost compatibility.

No live provider requests, customer charges, migrations, hosted storage changes, staging deployment or production changes are included.

## Audio adapter evidence shape

The synchronous ElevenLabs speech and sound-effect adapter now passes structured billable usage to both its durable submission-receipt callback and actual-cost resolver:

- Speech records `characterCount`, preferring the provider's positive integer `character-cost` receipt and falling back to the exact submitted text length when the response omits that header.
- Sound effects record the approved requested duration as `audioMinutes`, normalized to six decimal places.
- The workflow node output preserves the same structured usage beside the actual-cost evidence so terminal financial settlement can reconcile it against the original reservation.

The audio node result now carries the required `provider_task_receipt` evidence type so the existing Neon workflow terminal financial resolver can accept it alongside the provider task ID, evidence reference, USD amount and immutable usage.
