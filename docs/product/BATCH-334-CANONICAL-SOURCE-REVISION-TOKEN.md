# Batch 334 — Canonical source revision token

## Problem

A revision token based on ordinary JSON serialization can change when equivalent objects are serialized with a different property order. That can create false stale-plan warnings when a series is loaded from a different persistence path.

## Change

The source revision token now hashes a canonical JSON representation:

- Object keys are sorted recursively.
- Array order is preserved because episode, scene and shot order is meaningful.
- Undefined object properties are omitted, matching JSON object serialization behavior.
- The payload includes schema version, series identity and creative brief, defaults, story bible, season arcs, source update timestamp and the complete selected season.

The token is versioned as `fnv1a64c-v1-…`. It remains a deterministic change detector, not a cryptographic integrity or authorization mechanism.

## Tests

- Reordered object keys produce the same token.
- Season-arc or creative-plan changes produce a different token.
- Existing stale/missing revision reconciliation tests remain in place.

## Safety

No data is written or migrated. The token is only embedded in the exported OTIO metadata and compared during local review.
