# Batch 540 — one canonical fingerprint across OTIO approval and execution

## Change

The durable approval and revision stores already use `canonicalJson` to produce deterministic SHA-256 fingerprints and snapshots. The authoritative conform execution service previously carried a separate recursive serializer with slightly different validation semantics.

This batch removes that duplicate implementation and imports the shared `server/canonical-json.mjs` utility in the execution service.

- Approval creation fingerprints the plan with the shared canonical JSON implementation.
- Execution reloads the authoritative series, rebuilds the plan, and fingerprints it with the same shared implementation.
- Revision persistence continues to use the same implementation for snapshot serialization and checksums.
- The execution-service test fixture now uses the shared canonical serializer too.

The result is one source of truth for key ordering, array ordering, JSON compatibility and deterministic plan identity across the complete approval → execution → persistence path.

## Safety

This is a deterministic serialization refactor and test-fixture alignment only. It does not change plan eligibility, project authorization, approval actor checks, source revision validation, action-set validation, transaction boundaries, revision persistence, provider execution, media import, credit reservation or publication.

No hosted migration, staging write, provider request, billing mutation, deployment, restart or production change.
