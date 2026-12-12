# Batch 410 — ElevenLabs Sound Effects loop control

## Scope

Adds explicit seamless-loop control for governed ElevenLabs Sound Effects v3 workflow nodes.

## Behavior

- New sound-effect nodes default to `loop: false`.
- The workflow canvas exposes a **Seamless loop** checkbox.
- The saved boolean is included in the immutable quote request descriptor and therefore in request identity.
- The Neon worker adapter forwards the exact approved loop flag to the provider gateway.
- The gateway validates that loop is a boolean and sends it as the provider's `loop` request field.
- Loop mode does not change the usage quantity used by the current duration-based quote; duration remains explicit and the exact model rate card remains required.
- Legacy v2 requests remain model-scoped and continue to require their own exact v2 rate card.

## Safety

- Saving a node performs no provider request.
- Quote creation performs no provider request.
- A missing exact model rate card fails closed before owner approval.
- Remote generation remains blocked unless both provider and remote-spending gates are enabled and an owner approves the quote.
- No credentials, hosted migrations, live generation, customer charges or production deployments are part of this batch.

## Provider reference

ElevenLabs' Sound Effects API exposes the optional `loop` parameter on the sound-generation request:
https://elevenlabs.io/docs/api-reference/text-to-sound-effects/convert
