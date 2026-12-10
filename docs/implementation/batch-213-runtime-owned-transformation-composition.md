# Batch 213 — runtime-owned transformation dependency composition

## Problem

The dedicated worker process previously invoked the transformation dependency factory before creating the Neon runtime. That meant the factory could not receive the canonical pool, transformation plan/task repositories, workflow asset repository, queue, financial ledger or storage instance. A factory could only return a preassembled bundle or create duplicate clients, neither of which proves a single canonical resource boundary.

## Changes

- Move dependency-factory execution into `createNeonStagingRuntime`, after its canonical pool, queue, transformation repository, workflow asset repository, financial ledger and private storage have been composed.
- Pass those exact runtime-owned instances, the validated provider registry, quote policy and worker identity to the factory.
- Keep explicit dependency injection available for deterministic tests and controlled adapters.
- Validate adapter execution methods, private media, QA, authoritative actual-cost, credit settlement and both authorization callbacks before worker construction.
- Apply the separate submit authorization callback in addition to the general job authorization for the submit operation.
- Keep transformation startup behind all existing independent staging, worker, storage, billing and remote-execution gates.

## Safety

This is composition and contract work only. No provider call, live storage/database write, migration, secret change, billing mutation, paid infrastructure, Render configuration change, deployment, restart, production change, merge or deletion. No historical SQLite source is touched. The transformation flag remains default-off.

## Batch 231 — transformation-only provider registry

- Permit a provider registry with an empty legacy `adapters` array when the explicit `transformation` bundle is present.
- Keep the legacy worker adapter list null/empty; pass the transformation provider registry separately to the canonical runtime.
- Add a process-level regression proving the Aleph-only configuration starts only after the transformation-specific readiness gate.

## Batch 232 — canonical private output read-back

- After copying a provider-ingested output into the canonical owner/project private storage path, call the storage adapter's `verifyObject` with the exact expected byte size, SHA-256 and media type.
- Fail closed if verification returns false or throws.
- Do not register/promote the output in the workflow asset repository until the canonical private object is independently verified.
- Add positive verification-argument assertions and a negative regression proving unverified bytes never become a ready workflow asset.

## Verification status

The new source and regression changes are committed on this feature branch. Exact-head CI for the latest branch head is still pending; no new passing claim is made. The PR remains draft and non-mergeable pending dependency-branch reconciliation and exact-head CI.
