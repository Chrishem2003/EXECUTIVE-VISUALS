# Batch 181 — Governed Neon workflow audio execution

## Competitive research translated into product requirements

Higgsfield's current Cinema Studio changelog emphasizes reusable project-level direction, character/visual references, camera and lens control, emotion/performance direction, and longer multi-shot generation. Its tool guide separates cinematic production, product advertising, workflow composition and agent-directed project execution. Runway's Edit Studio/Aleph direction emphasizes localized edits that preserve untouched source content, image-guided edits and changes that can span multiple shots. These are useful competitive signals, not features to copy verbatim.

Sources reviewed:
- https://higgsfield.ai/creator-hub/changelog
- https://higgsfield.ai/creator-hub/help-center/tools/which-higgsfield-tool-should-i-use
- https://runway.com/news/introducing-aleph-2-and-edit-studio
- https://runway.com/changelog

## Provider API evidence

The ElevenLabs adapter was checked against current official API references rather than relying on old endpoint assumptions:
- Text-to-speech: https://elevenlabs.io/docs/api-reference/text-to-speech/convert
- Sound effects: https://elevenlabs.io/docs/api-reference/text-to-sound-effects/convert
- Dubbing project creation: https://elevenlabs.io/docs/api-reference/dubbing/create-project
- Dubbing language targets: https://elevenlabs.io/docs/api-reference/dubbing/language-targets/create-language-target
- Dubbing v2 and deprecated legacy route notice: https://elevenlabs.io/docs/changelog/2026/10/26
- SFX v3 launch and model behavior: https://elevenlabs.io/blog/sfx-v3-for-developers

The current sound-effects API exposes a `character-cost` response header. Batch 181 captures that receipt and refuses to settle guessed usage when it is absent. Dubbing v2 is a project plus language-target lifecycle; project creation can queue the first target and charges a minimum one-language amount, so the existing quote must cover that minimum before submission.

## Implemented in this batch

- Fixes a tenant-scope defect in the Neon workflow node executor: asset resolution now receives the actual claimed job and immutable run context instead of reading undeclared variables.
- Rejects job/run owner or project mismatches before private storage access.
- Adds explicit workflow node contracts for ElevenLabs speech generation, sound-effect generation and dubbing submission.
- Audio execution remains fail-closed unless a complete governed ElevenLabs adapter is explicitly injected.
- Requires a structured cost estimate before audio dispatch; adapter governance still requires an exact versioned rate card, approval, customer/provider reservation, consent, private output ingestion and actual-cost settlement.
- Persists only internal private asset IDs for completed audio output; dubbing persists provider task handles and requires durable journal/task persistence.
- Adds owner/project scope to ElevenLabs voice authorization, reservation, ingestion metadata and settlement calls.
- Fixes sound-effect request cancellation propagation.
- Uses ElevenLabs’ returned `character-cost` response header as the SFX usage receipt; if the provider omits or corrupts it, the reservation is held for reconciliation rather than settled against a guessed duration-based quantity. Duration is optional per the provider API.
- Adds focused tests for tenant scope, lease checks, fail-closed behavior, private asset outputs, settled audio, cost estimate requirements and dubbing task persistence.

## Explicit non-completion

- This does not register ElevenLabs credentials or rate cards, instantiate financial reservation services, or turn on remote audio generation.
- Localization remains a separate durable staged workflow; translation, transcript, subtitle timing, graphics localization and human review handlers still need production-grade service adapters.
- No migration is applied, no staging/production service is enabled, and no paid generation gate is changed.

## Validation required

Run the focused Node tests for the workflow node executor and ElevenLabs adapter, the full server verification shard, and the repository CI suite. This PR is a stacked draft on the current durable-worker head and must be reviewed after PR #957 and its base chain.

### Tenant identity hardening

Private asset and provider operations now require valid owner and project UUIDs on both the claimed Neon queue job and immutable workflow run. The two pairs must match exactly. Missing context or any owner/project mismatch fails before asset lookup, provider reservation or object-storage access.
