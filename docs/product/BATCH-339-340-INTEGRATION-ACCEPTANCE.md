# Batches 339–340 — integrated OTIO workflow acceptance

## What is implemented in this feature stack

- Batch 339 builds a current conform plan and applies explicitly approved actions to a detached in-memory OTIO copy.
- Batch 340 exposes the season-level reconciliation and conform plan in the Series Producer review workspace.
- The imported source document is not mutated by the apply function.
- The apply function explicitly reports that its output is not persisted, media is not imported, providers are not submitted, credits are not reserved and publication is not approved.
- Batch 341 adds a tenant-scoped PostgreSQL approval ledger with plan snapshots, SHA-256 fingerprints, exact action IDs, idempotency, one-time consumption/revocation and audit events.

## Integration boundary that must remain explicit

The PostgreSQL approval collection/consume API and the detached-copy conform function are separate components. The current server route does not yet load the authoritative series/season assembly and imported OTIO document, compare the durable approval fingerprint to a freshly rebuilt plan, invoke the detached-copy apply operation, and persist a new timeline revision as one idempotent audited operation.

Therefore, an approval record or successful consume response must not be represented in the UI as a completed conform. The current Series Producer OTIO panel remains a review surface; the detached-copy function remains an isolated domain operation.

## Acceptance gates for closing the workflow

1. Resolve the project, series, season and source revision from authenticated server-side records; never trust browser-supplied ownership or source revision.
2. Load the authoritative imported OTIO and rebuild reconciliation and the conform plan immediately before application.
3. Verify the approval is approved, belongs to the authenticated actor/project/season, has the exact current plan fingerprint and action IDs, and is consumed atomically at most once.
4. Apply only to a detached copy. Reject stale revisions, duplicate actions, unsupported manual reconstruction and partial approvals.
5. Persist the resulting timeline as a new revision with an idempotency key and audit event; never overwrite the imported source.
6. Return a durable receipt containing the new revision identity and approval identity. A retry must return the same receipt rather than apply twice.
7. Keep rendering, media ingestion, provider submission, credit reservation and publication behind their separate explicit approvals and release gates.

## Release status

The component-level CI passing for Batches 339–341 is not proof that the complete approval-to-persisted-timeline workflow is connected. Do not enable this workflow in hosted staging or production until the acceptance gates above are implemented and exercised against the isolated PostgreSQL staging project.
