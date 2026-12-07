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
