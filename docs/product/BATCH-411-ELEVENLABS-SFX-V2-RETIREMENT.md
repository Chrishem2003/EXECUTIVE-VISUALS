# Batch 411 — enforce ElevenLabs Sound Effects v2 retirement

## Scope

Adds a deterministic sunset guard for the legacy `eleven_text_to_sound_v2` model.

## Behavior

- Before 1 March 2027 UTC, saved v2 nodes remain supported only when their exact legacy v2 rate card is configured.
- At and after 1 March 2027 UTC, the quote descriptor rejects v2 nodes with `WORKFLOW_ELEVENLABS_SOUND_MODEL_RETIRED`.
- The provider gateway independently rejects v2 submissions with `ELEVENLABS_MODEL_RETIRED`, even if an old quote or direct adapter call bypasses the quote layer.
- The gateway and quote configuration accept an injectable clock for deterministic boundary tests.
- V3 remains the default and requires its own separately administrator-verified rate card.

## Safety

- The retirement check runs before a provider request.
- No provider request, customer charge, hosted migration, production deployment or paid infrastructure action is performed.
- A missing or retired model is fail-closed before owner approval and provider execution.

## Provider reference

ElevenLabs documents SFX v2 as deprecated and schedules its removal for 1 March 2027, with v3 as its successor:
https://elevenlabs.io/docs/overview/capabilities/sound-effects
