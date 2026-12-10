# Batch 543 — restore OTIO approvals only for the exact plan snapshot

## Defect

Series Producer previously selected a prior approval by project, series, season and source revision token. Multiple different conform plans can be created from the same source revision. A consumed approval for one plan could therefore be restored while the user was reviewing a different plan for that same season.

## Fix

- Include the durable approval's `planSnapshot` in the approval-list response type.
- Canonically serialize both the current review plan and each stored plan snapshot using the same JSON rules as the server canonical fingerprint utility (sorted object keys, ordered arrays, finite numbers, dense arrays and plain JSON objects).
- Restore an approval only when its series, season, source revision token and complete canonical plan snapshot all match.
- Preserve the existing exact revision receipt validation from Batch 542 when restoring consumed approvals.

A different plan on the same source revision is no longer mislabeled as previously approved or consumed; it remains available for its own approval flow.

## Regression coverage

The Series Producer UI contract asserts that approval restoration compares the complete canonical plan snapshot rather than relying on source revision identity alone.

## Safety

Client-side matching only. No approval ledger writes, schema changes, migrations, provider execution, credit or billing changes, storage writes or deployment changes.
