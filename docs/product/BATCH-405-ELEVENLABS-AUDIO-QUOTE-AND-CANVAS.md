# Batch 405 — Governed ElevenLabs audio workflows and rate-card quotes

## Delivered

- Adds typed Workflow Canvas nodes for ElevenLabs speech generation, sound-effect generation and audio/video dubbing.
- Adds dedicated configuration for speech text, voice ID, model, output format and bounded voice settings.
- Adds sound-effect prompt, explicit 0.5–30 second duration and bounded prompt influence.
- Adds private project audio/video selection, target/source locale and measured source duration for dubbing.
- Extends provider quote descriptors to bind the exact text/voice/model, sound-effect prompt/duration and dubbing source/locale/duration into the immutable workflow request hash.
- Extends the source-backed rate-card estimator with character-block and audio-minute dimensions.
- Adds regression tests for quote calculation, duration requirements, locale validation and the customer-facing canvas contract.

## Pricing and rate-card policy

The current ElevenLabs API pricing page lists Text-to-Speech at USD $0.08 per 1,000 characters for standard models and USD $0.04 for Flash/Turbo models, Sound Effects at USD $0.12 per minute, and Dubbing v2 at USD $2.20 per minute. These figures are reference evidence only; they are not hard-coded as customer prices or provider costs.

- Official pricing source: https://elevenlabs.io/pricing/api
- The runtime must use an exact, fresh, source-fingerprinted USD rate card in `NEON_WORKFLOW_PROVIDER_RATE_CARDS_JSON`.
- Speech rate cards use `characterBlockMinor` per 1,000 characters.
- Sound-effect and dubbing rate cards use `audioMinuteMinor` per minute.
- Missing, stale, mismatched or unverified rate cards fail closed. The quote remains immutable for approval and settlement.

## Execution and safety boundary

Saving a workflow node does not call ElevenLabs. Execution still requires the provider and remote-spend gates, the canonical tenant/project authorization, a matching immutable quote and approved budget, durable pre-submission journaling, private asset publication, authoritative actual-cost evidence and idempotent settlement. Ambiguous submissions are not automatically retried.

No live provider requests, customer charges, migrations, hosted storage mutations, production deployments, paid infrastructure or production data changes are part of this batch.

- Dubbing now compares the immutable quoted duration with the independently probed private source duration (0.1-second precision) before the provider submission journal or HTTP request. Mismatches fail closed and require a fresh quote.
