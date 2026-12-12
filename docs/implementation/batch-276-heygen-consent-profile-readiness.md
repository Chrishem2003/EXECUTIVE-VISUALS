# Batch 276 — fail closed on HeyGen consent profile readiness

## Finding

The project-scoped HeyGen consent resolver checked owner/project scope and rejected deleted or revoked records, but it did not require identity and voice profiles to be in the ready state. A pending, suspended or quarantined profile could therefore pass the consent checks if it retained otherwise valid evidence. The shared identity-consent validator also trusted its supplied clock when checking expiry; an invalid Date produced a NaN comparison that could bypass expiry enforcement.

## Changes

- Require the selected identity profile and voice profile to be explicitly `ready` before authorizing HeyGen avatar generation.
- Preserve the existing owner/project, provider identity, voice ID, scope, evidence-reference and expiry checks.
- Keep source image readiness and project ownership checks intact.
- Require a valid Date instance for real-person consent expiry evaluation.
- Add tests for pending, suspended and quarantined profiles, plus invalid verification clocks.

## Safety

Deterministic source and test changes only. No HeyGen API calls, avatar/video generation, consent records, database writes, migrations, credential changes, deployments or production changes.
