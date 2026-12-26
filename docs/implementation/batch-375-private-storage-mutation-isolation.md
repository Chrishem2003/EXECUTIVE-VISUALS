# Batch 375 — private storage mutation isolation

## Purpose
Strengthen the staging-only private media acceptance test so it proves that a second authenticated tenant cannot read, overwrite, or delete another tenant's object, and that the owner's original bytes remain intact after denied mutation attempts.

## Changes
- Exercise cross-tenant authenticated overwrite using `x-upsert: true` against the owner's exact temporary object path.
- Exercise cross-tenant authenticated deletion against the same object path.
- Accept only explicit authorization-denial responses (401, 403, or 404); unexpected responses fail closed.
- Re-read the object as its owner after mutation attempts and compare the exact bytes.
- Keep service-role cleanup in the existing `finally` path. A cleanup failure remains a failed acceptance result.
- Correct the successful acceptance receipt so `temporaryObjectDeleted` is true only when the function returns successfully; cleanup failure overrides the pending return.
- Add the test to the product verification batch and document the expanded acceptance scope.

## Verification
- Unit tests cover successful private round-trip, public-bucket refusal, cross-tenant read denial, cross-tenant overwrite denial, cross-tenant delete denial, owner-byte integrity, signed-URL host/path validation, identity verification and cleanup failure.
- The real Supabase acceptance remains owner-triggered via the existing `staging` GitHub environment. It is not executed by pull-request CI because it creates and deletes an object in the connected staging bucket.

## Safety
- Branch is stacked on Batch 374 PR #1802.
- No live storage call, provider spend, production change, database migration, paid infrastructure, or deployment is performed by this PR.
- Do not promote until Batch 372–374 parent gates and isolated staging acceptance are complete.
