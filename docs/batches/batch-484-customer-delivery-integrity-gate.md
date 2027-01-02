# Batch 484 — Customer delivery manifest integrity gate

## Problem

Batch 483 compiles and persists a customer delivery specification, then records reviewer sign-off. A sign-off must not succeed if the stored package has been altered or its source campaign blueprint/distribution plan has changed since compilation.

## Delivered

- Recomputes the SHA-256 manifest from the persisted package fields before reviewer sign-off.
- Recompiles the expected manifest against the current campaign and current distribution plan, so a valid old digest cannot authorize a stale package.
- Rejects malformed review state, forged sign-off history, or side-effect flags that contradict this planning-only package.
- Applies the integrity check before the idempotent already-approved response, preventing corrupted approved records from being treated as valid.
- Returns an explicit `integrityVerified` result on successful sign-off and idempotent replay.
- Adds tests for manifest tampering, stale plan lineage, invalid review state, invalid sign-off history and forbidden side-effect flags.

## Safety and scope

- This is an integrity and authorization gate, not a media archive, upload, download or publishing implementation.
- It performs no provider calls, generation, rendering, credit reservation/deduction, payment, storage writes, migration or deployment.
- Existing project owner/reviewer authorization, workspace revision checks and human checklist confirmation remain required.
- It does not claim that referenced media exists or that platform/legal requirements have been satisfied.

## Verification

- `npm run verify:customer-delivery-packages`
- `npm run typecheck`
- `npm run build`
- Exact-head repository CI and campaign intelligence regression checks.

## Follow-on acceptance

The next delivery implementation must bind real, tenant-authorized media assets to the approved manifest, verify checksums against private storage, and create a controlled expiring handoff without bypassing asset rights, access revocation or audit history.
