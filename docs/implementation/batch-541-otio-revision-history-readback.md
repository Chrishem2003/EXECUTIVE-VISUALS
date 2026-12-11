# Batch 541 — restore saved OTIO revisions from immutable revision detail

## Defect

The Series Producer restored a previously consumed approval by searching the revision-history list and reading `otioSnapshot` directly from the matching list item. The PostgreSQL revision list intentionally returns compact metadata and omits the potentially large OTIO snapshot; full snapshots are available only from the revision-detail endpoint.

That mismatch allowed the UI to show a consumed approval and revision identity while restoring an undefined timeline snapshot.

## Fix

- Treat the history list as metadata only.
- Preserve the returned revision summaries in the review workspace.
- Resolve the matching consumed approval by its immutable revision ID.
- Fetch `GET .../otio-conform/revisions/{revisionId}` to retrieve the actual saved OTIO snapshot.
- After a successful apply, immediately insert the returned persisted revision receipt into the visible history list, de-duplicated by revision ID and sorted newest-first.

## Regression coverage

The Series Producer UI contract now asserts that consumed-approval restoration requests the revision-detail endpoint and that successful apply refreshes the visible history from the durable receipt.

## Safety

Read-only revision detail retrieval and local UI state updates only. No database schema, storage, provider, credit, billing, deployment or production behavior changes.
