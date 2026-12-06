# Batch 335 — Reject conflicting OTIO identity metadata

## Problem

The OTIO exporter writes project, series and season identity into both the timeline root and the stack. The importer previously used root metadata first and only consulted stack metadata when root metadata was absent. A file with contradictory root and stack identity values could therefore hide a foreign project or season in the secondary metadata layer.

## Change

Reconciliation now validates every present identity value at both metadata levels:

- Project ID must match the selected private project.
- Series ID must match the selected series.
- Season ID must match the selected season.
- Missing metadata may fall back to the other level, but any present foreign or conflicting value rejects the import.

Source revision tokens are also compared across both metadata levels. If either present token is stale or the two tokens conflict, the review is marked stale.

## Tests

Adds cases for root/stack conflicts in project, series and season identities, plus conflicting source revision tokens. Existing stack-level fallback and stale-revision tests remain.

## Safety

A conflicting identity is rejected before shot reconciliation. No media is imported, no timeline is mutated and no provider or billing action is invoked.
