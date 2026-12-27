# Batch 399 — Server-authoritative campaign routing

**Status:** implementation draft; exact-head CI and isolated staging acceptance required.  
**Parent:** Batch 373 margin-aware campaign routing.  
**Safety:** advisory only. No provider calls, worker enqueue, credit reservation/deduction, payments, campaign publishing, migrations, new infrastructure or production changes.

## What changed

The previously disabled campaign routing endpoint now receives a server-side candidate resolver from the production server composition. The browser supplies only the approved variant, creative requirements and optimization preference. It cannot supply provider pricing, customer quote amounts, margin policy, model quality, reliability or latency evidence.

The resolver:
- Reads only providers whose server-side registry status is ready and whose model/adapter is execution-verified.
- Requires an exact provider/model match in the current server VIDEO_MODEL_PRICING_JSON schedule.
- Uses the existing estimator and customer credit pricing policy. The provider amount used for margin decisions is rounded upward to the configured minor-unit scale; the unrounded source estimate is retained separately. It does not infer foreign-exchange rates; this first release requires USD and a 100-minor-unit scale.
- Binds each customer quote to an immutable SHA-256 fingerprint of its exact pricing record and a short-lived, maximum 15-minute approval window.
- Requires a server-configured contribution-margin floor.
- Requires separate, verified, source-linked quality, reliability and p95-latency evidence with sample counts, timestamps, evidence URLs and SHA-256 references.
- Excludes candidates without matching evidence rather than manufacturing quality, latency or failure-rate values.
- Returns a safe 503 with a stable error code when pricing, margin or evidence configuration is incomplete.

## New server configuration

CAMPAIGN_ROUTING_MIN_CONTRIBUTION_MARGIN_BPS — required integer from 0 through 9500.

CAMPAIGN_ROUTING_EVIDENCE_JSON — server-only JSON array, maximum 100 unique provider/model records. Each record requires:
- provider, model, verified: true, evaluationVersion
- qualityScore, qualitySampleCount, qualityMeasuredAt, qualityEvidenceReference, qualityEvidenceSha256
- failureRate, reliabilitySampleCount, reliabilityMeasuredAt, reliabilityEvidenceReference, reliabilityEvidenceSha256
- p95LatencyMs, latencySampleCount, latencyMeasuredAt, latencyEvidenceReference, latencyEvidenceSha256

Each evidence group requires at least 25 observations, a timestamp no more than 90 days old and not in the future, an HTTPS evidence reference, the raw canonical JSON evidence artifact (maximum 32 KiB per metric), and its SHA-256 digest. The server recomputes the digest over the exact artifact bytes and checks that provider, model, evaluation version, metric, value, sample count and measurement timestamp match the routing summary. A supplied digest alone is never accepted as proof. The evidence must be produced and reviewed by the operator; do not populate it from model marketing claims or unverified synthetic values.

Optional server controls:
- CAMPAIGN_ROUTING_MAX_FAILURE_RATE (default 0.2)
- CAMPAIGN_ROUTING_MIN_QUALITY_SCORE (default 0.65)
- CAMPAIGN_ROUTING_MAX_COST_USD
- CAMPAIGN_ROUTING_ALLOW_MODELS
- CAMPAIGN_ROUTING_DENY_MODELS

Existing VIDEO_MODEL_PRICING_JSON and CUSTOMER_CREDIT_* policy remain authoritative. Missing, stale or currency-incompatible configuration blocks recommendations.

## API and data safety

- Authenticated project access and approved-variant checks remain mandatory.
- Recommendation persistence remains workspace-revision guarded and idempotent by the current quote; selected recommendations retain quality, reliability and latency evidence references, sample counts, measurement times, evaluation version and supplied SHA-256 attestations.
- Resolver errors return 503 and do not persist a recommendation.
- Recommendation response remains advisory. Provider calls, credit reservations, credit deductions and publication remain zero.
- No quote approval-to-reservation handoff is introduced by this batch.

## Verification gates

- Exact-head full product verification, financial, billing and PostgreSQL integration workflows.
- Resolver unit tests for quote construction, source fingerprints, evidence freshness, missing reliability evidence, currency mismatch and exact provider/model pricing.
- API test proving missing evidence returns 503 without persistence.
- Isolated Neon staging acceptance for owner/non-owner isolation, workspace revision conflicts, quote expiry and idempotent recommendation reads.
- Do not enable campaign routing for paying customers until evidence configuration is independently reviewed and the existing approval/reservation lifecycle is proven end-to-end.
