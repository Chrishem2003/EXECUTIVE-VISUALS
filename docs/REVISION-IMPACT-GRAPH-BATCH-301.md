# Revision Impact Graph — Batch 301

**Status:** Implemented as a deterministic, read-only domain engine; draft PR for review  
**Scope:** Pure planning only. No provider, database, storage, billing or production calls.

## Why this batch matters

Current market leaders increasingly support localized video revisions and sequential edits. Their workflows make it easier to alter a selected moment, product, person, location or lighting treatment rather than restart an entire production. Executive Visuals already has a single-shot revision brief; Batch 301 adds the missing dependency-aware impact analysis around that capability.

## Implemented

- A bounded typed graph for briefs, storyboards, shots, characters, locations, props, references, assets, timeline clips, audio, captions, renders, deliveries, reviews and approvals.
- Deterministic downstream impact propagation from changed artifacts to dependent artifacts.
- Shortest deterministic impact paths to explain why an artifact is affected.
- Explicit distinction between direct changes, dependent artifacts and unaffected assets.
- Provider-capability-aware shot strategy: local edit candidate only when capability is explicitly supported; unsupported means rerender; unknown means blocked.
- Dependent shots are sent to continuity review, not automatically regenerated.
- Dependent approvals are marked as needing invalidation/re-approval.
- Bounded graph size, dependency count, unique IDs, missing dependency and cycle validation.

## Safety and commercial boundaries

The planner is read-only. It does not invalidate persisted approvals, modify timelines, create quotes, reserve credits or submit providers. Its output always states:

- `providerSubmitted: false`
- `executionAllowed: false`
- `pricingStatus: not-quoted`
- `estimatedCost: null`
- `requiresFreshPreflight: true`
- `requiresExplicitApproval: true`

A future server integration must recompute the graph against the authoritative tenant-scoped source revision, bind it to a server-generated digest, check current provider capabilities and rate cards, create a quote, and reject stale approvals. This client/domain graph is not an authorization token or a cryptographic approval fingerprint.

## Verification

`npm run test:revision-impact-graph` runs unit tests for deterministic ordering, propagation, approval invalidation recommendations, capability uncertainty, cycles, missing dependencies, bounds and immutability.

## Next step

Batch 302 should add the server-side, tenant-authorized revision quote and approval boundary using the existing project access, provider preflight and financial reservation systems. No new billing ledger or provider execution subsystem should be introduced.
