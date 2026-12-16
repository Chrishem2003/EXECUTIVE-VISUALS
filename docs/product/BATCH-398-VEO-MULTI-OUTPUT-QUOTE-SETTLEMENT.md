# Batch 398 — Veo multi-output generation and cost settlement

## Capability

The governed Google Veo workflow now accepts a bounded `sampleCount` from 1 through 4. The value is part of the immutable workflow request and request hash, so a change in variant count changes the approval identity.

## Financial behavior

- The quote descriptor multiplies requested clip duration by the requested sample count.
- The provider adapter sends the exact requested count to Vertex AI.
- The completed task is privately ingested as one asset per returned GCS output.
- Actual billable output seconds are calculated from the returned output count and the provider-reported clip duration.
- Actual-cost reconciliation uses the total returned output seconds against the same immutable rate-card snapshot used for approval.
- The existing approved maximum-provider-cost reservation remains the hard ceiling; over-budget actual usage is not silently accepted.

## Bounds and failure behavior

- Sample count must be an integer from 1 to 4.
- Existing Veo duration (4, 6 or 8 seconds), resolution and aspect-ratio validation remain unchanged.
- The provider output collection remains bounded to four allowlisted GCS objects.
- No new provider credentials, storage buckets, migrations, paid infrastructure, production deployments or remote generation requests are created by this change.

## Verification

Tests cover request hashing, invalid sample counts, provider request payload, multiple private output URLs, aggregate billable seconds, and actual cost reconciliation against the approved rate card.
