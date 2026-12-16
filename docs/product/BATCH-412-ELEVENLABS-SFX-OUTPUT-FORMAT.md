# Batch 412 — governed ElevenLabs SFX output formats

## Scope

Adds a user-selectable, quote-bound MP3 output format for ElevenLabs Sound Effects v3.

## Behavior

- New sound-effect nodes default to `mp3_44100_128`.
- The workflow canvas offers:
  - Compact MP3: `mp3_22050_32`
  - High-quality MP3: `mp3_44100_128`
- The chosen format is saved on the node and included in the immutable quote request descriptor.
- The worker adapter forwards the exact approved format to the provider gateway.
- The gateway sends `output_format` as the documented API query parameter and validates it against the enabled allow-list.
- Unsupported or unapproved formats fail before any provider request.
- Existing saved nodes without an output format retain the high-quality default.

## Safety and commercial controls

- The format is part of the approval-bound request identity; changing it requires a new quote.
- The gateway intentionally does not expose higher-bitrate formats that may require a higher provider subscription tier.
- No provider rate card or customer price is inferred from audio quality.
- Existing exact model-specific rate-card and owner-approval controls remain unchanged.
- No live provider requests, customer charges, hosted migrations, production deployments or paid infrastructure actions.

## Provider reference

The Sound Effects API accepts `output_format` as a query parameter:
https://elevenlabs.io/docs/api-reference/text-to-sound-effects/convert
