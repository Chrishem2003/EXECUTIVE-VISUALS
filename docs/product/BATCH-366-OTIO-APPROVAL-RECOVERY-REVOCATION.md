# Batch 366 — durable OTIO approval recovery and revocation

## Customer capability

The Series Producer OTIO review now recovers existing approval and conform state from PostgreSQL after the user re-imports the same OTIO file. Approved conform requests can also be explicitly revoked before application.

## Recovery behavior

- After importing/reconciling an OTIO document, the UI lists the current actor's durable approvals for the selected project.
- It matches approvals by series, season and exact source revision token.
- An existing approved approval is restored into the review so the user can apply or revoke it rather than creating a duplicate.
- If the approval was already consumed, the UI loads the matching immutable revision and its persisted OTIO snapshot, restoring the revision/checksum and download action.
- If the ledger cannot be reached, the editorial review remains available and reports the recovery warning instead of discarding the review.

## Revocation

- Adds an explicit Revoke approval action for an approved, unapplied conform.
- Uses the existing authenticated `POST /api/core-postgres/projects/:projectId/season-otio-approvals/:approvalId/revoke` endpoint.
- Revoked approvals remain visible as revoked and cannot be applied.
- Consumed approvals cannot be revoked.

## Safety

- Approval recovery is scoped to the selected project, series, season and exact source revision.
- The backend remains authoritative for actor, project, status, source revision and plan fingerprint checks.
- No imported timeline or series source is mutated; no media/provider/credit/render/publication activity is triggered.

## Verification

Existing approval API tests cover listing and revocation semantics. Product build/typecheck and full product verification are required on this feature branch before merging into the Batch 341 integration branch.
