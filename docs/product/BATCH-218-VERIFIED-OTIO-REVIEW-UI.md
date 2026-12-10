# Batch 218 — integrity-verified OTIO history in Series Producer

## Customer-facing change

The Series Producer revision-history panel now loads the ordinary revision metadata list and the authenticated `latest-verified` endpoint together. The panel presents the history as verified only after the server has verified the entire bounded revision chain and the returned latest persisted snapshot agrees with the newest metadata row.

The UI checks:

- The integrity report explicitly says `valid: true` and contains a safe non-negative revision count.
- An empty history has no revision snapshot and no metadata rows.
- A non-empty history has a verified snapshot whose revision ID, revision number and SHA-256 checksum match the newest metadata row.
- The latest revision is checked independently of the 50-row metadata display limit; the server verifier checks the complete bounded history.

If verification fails, the UI does not present the metadata list as trusted. It displays an integrity-unavailable warning and allows a later refresh.

## Verification

Added a UI contract regression for the authenticated endpoint, full-chain integrity state, latest-revision identity/checksum reconciliation and parallel request path. Exact-head product CI is required before acceptance.

## Safety

Feature branch stacked on Batch 544 / PR #1480. No migrations, database writes, provider calls, media/storage writes, deployments, merges, billing changes or production changes.
