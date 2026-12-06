# Batch 365 — Series Producer OTIO approval and conform controls

## Customer capability

The existing OTIO editorial review panel now connects to the durable PostgreSQL approval ledger and the trusted server-side conform execution API when the isolated PostgreSQL pilot is enabled.

## Workflow

1. Import an edited OTIO document and reconcile it against the active series/season loaded from the selected PostgreSQL project.
2. Review the generated action list, source revision status and blockers.
3. Explicitly approve an eligible, non-empty plan. The approval request uses a stable idempotency key across retries.
4. Explicitly apply the approved conform. The UI first reads the current revision head and sends it as the expected parent.
5. The server reloads the authoritative series from PostgreSQL, verifies owner/editor authorization, approval ownership/scope/status, source revision, exact plan fingerprint and approved action IDs, then persists the conform snapshot atomically.
6. The review panel shows the immutable revision ID, revision number and checksum and allows download of the persisted OTIO snapshot.

## Safety

- The original imported OTIO object and authoritative series plan are not mutated.
- A stale source or changed plan requires a fresh review and approval.
- Only project owners and editors can approve/apply; reviewers and viewers cannot.
- The operation does not import media, call a provider, reserve credits, render or publish.
- The UI path is available only when the PostgreSQL feature gate is enabled. The existing read-only review remains available otherwise.

## Verification

- The durable approval and execution APIs have PostgreSQL integration coverage for project RLS, approval lifecycle, revision persistence and idempotent replay.
- Build and typecheck cover the UI changes.
- Hosted staging browser acceptance is still required before production enablement.
