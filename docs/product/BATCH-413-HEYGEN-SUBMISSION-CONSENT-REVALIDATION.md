# Batch 413 — revalidate HeyGen identity and voice consent at submission

## Problem

HeyGen avatar preparation already checks project-scoped identity, image and voice consent. Preparation and provider submission are separate lifecycle steps, however: a consent grant may be revoked or expire after the input has been prepared but before the paid provider request is sent.

A one-time preparation check is not sufficient authorization for a later provider submission.

## Implementation

- Persist a minimal immutable authorization context alongside the prepared HeyGen request: owner, project, selected avatar/reference look or private source image, voice, operation and required engine.
- Re-run the configured project-scoped consent resolver immediately before `POST /v3/videos`.
- Fail closed if the current resolver response is missing, denied or no longer consent-verified.
- Keep the provider request payload and idempotency key unchanged; consent revalidation does not mutate the approved creative request.
- Use the same configured resolver for Avatar IV, Avatar V and legacy avatar video paths, including the built-in persistence-backed resolver composition.
- Freeze the retained owner/project scope to prevent accidental mutation between preparation and submission.
- Add a regression test proving a consent revocation between preparation and submission results in zero provider network calls.

## Security boundary

The provider request is not sent unless the latest identity and voice permissions are still valid for the exact owner/project and selected assets. The resolver must read authoritative current state; a workflow-supplied consent claim is never accepted as authority.

## Verification

CI is required on the exact PR head. No live HeyGen request, customer charge, production migration, deployment or paid infrastructure action is part of this batch.

## Provider references

- HeyGen developer API: https://www.heygen.com/docs
- HeyGen consent-video requirements: https://help.heygen.com/en/articles/12092609-recording-your-consent-video
- HeyGen digital-twin consent error handling: https://help.heygen.com/en/articles/9824740-digital-twin-creation-error-codes
