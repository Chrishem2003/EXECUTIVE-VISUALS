# Batch 241 — Durable authorization for reused workflow outputs

## Problem

The durable Neon workflow creation route still called SQLite-backed `getAccessibleAsset` for locked/reused output IDs before dispatch. That meant the supposedly durable path retained a local asset authorization dependency even after the run and queue moved to Neon.

## Change

- Add `authorizeNeonWorkflowLockedOutputs`, which validates graph references and bounded UUID asset IDs.
- Resolve each unique reused asset through the Neon workflow asset repository using the authenticated owner and project scope.
- Fail closed when the repository/project scope is unavailable, a lookup errors, an asset is hidden, or the returned receipt does not match the requested owner/project/asset.
- Keep the existing SQLite lookup only on the legacy non-Neon execution path.

## Safety

No live migration, production change, deploy, secret modification, paid resource, or data deletion. The new path does not dual-read or fall back to SQLite.

## Remaining cutover blockers

The runtime readiness report still explicitly identifies workspace/timeline context and workflow usage/settlement as not ported. This batch removes only the locked-output authorization dependency; it does not declare the overall PostgreSQL executor cutover complete.
