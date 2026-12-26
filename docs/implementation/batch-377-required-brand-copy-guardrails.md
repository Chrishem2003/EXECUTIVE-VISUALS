# Batch 377 — required brand copy guardrails

## Problem
The campaign preflight already blocked prohibited brand language, but it did not enforce positive brand requirements. A campaign could avoid forbidden terms while omitting a required tagline, product name, campaign phrase or disclosure configured by the brand owner.

## Implementation
- Add optional `brand.requiredTerms` to the campaign-copy audit contract.
- Enforce every configured phrase separately for each channel deliverable.
- Search hooks, captions, script beats and production notes together within that deliverable.
- Match case-insensitively and respect whole-term boundaries for word-led phrases.
- Emit a channel- and template-specific blocker when a required phrase is missing.
- Cap configured required phrases at 80 entries and ignore empty/too-short entries.
- Leave behavior unchanged when no required phrases are configured.
- Add regression coverage for cross-channel isolation, case-insensitive phrase matching, whole-term boundaries and empty policy.

## Verification
The focused `verify:campaign-copy-compliance` suite is already part of `verify:batch:06` and therefore the product verification workflow.

## Product boundary
This is deterministic text-policy enforcement, not proof of legal compliance, truth, or platform approval. Brand owners must configure their approved terms accurately. The check does not approve, generate, spend credits or publish.
