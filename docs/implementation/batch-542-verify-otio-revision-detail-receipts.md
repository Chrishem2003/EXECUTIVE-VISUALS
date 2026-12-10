# Batch 542 — verify immutable OTIO revision details against history receipts

## Problem

The revision-history list is the compact, authenticated metadata receipt. The revision-detail endpoint returns the full immutable OTIO snapshot. The UI previously trusted the detail response without checking that its identity, revision number, checksum and durable conform marker matched the selected history receipt.

A malformed, stale or mismatched response could therefore be downloaded or restored under the wrong revision label.

## Change

- Add one shared client-side validator for revision-detail responses.
- Require exact revision ID, revision number and SHA-256 checksum equality with the selected history receipt.
- Require a Timeline.1 snapshot and the persisted conform marker.
- Use the validator for both consumed-approval restoration and revision downloads.
- Fail closed when a consumed approval has no matching immutable revision receipt.
- Add Series Producer UI contract regression assertions.

This validates consistency between the authenticated history metadata and the returned immutable snapshot. The checksum is compared to the server-issued history receipt; the browser does not claim to independently recompute the server's canonical JSON digest.

## Safety

No server authorization, persistence, migration, provider, credit, billing, storage or deployment behavior changed. The UI only reads authenticated revision detail and refuses to present a response that does not match its history receipt.
