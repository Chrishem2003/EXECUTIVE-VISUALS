# Batch 373 — Margin-Aware Campaign Creative Routing

**Status:** implementation draft; staging acceptance and CI required.  
**Base:** Batch 372 commercial release-truth branch.  
**Safety:** advisory only. No provider calls, credit reservations, deductions, payments, campaign publishing, production changes or migrations.

## Why this batch matters

Runway's public 2026 product material describes a media router that can optimize for quality, speed or cost, with cost caps and model allowlists. Higgsfield's public product material describes campaign-scale ad creation, reusable characters, node-based workflows and multi-model creative production. A simple model picker is no longer a defensible differentiator.

Executive Visuals should add a commercially safer layer: recommend a model only when the current provider cost, customer quote, quality evidence, reliability evidence and contribution margin can all be reconciled.

Research reviewed 26 December 2026:
- Runway Model Router: https://runway.com/runway-dev
- Runway model router announcement: https://runway.com/news/company-news/introducing-runway-dev
- Higgsfield product overview: https://higgsfield.ai/creator-hub/help-center/getting-started/what-is-higgsfield
- Higgsfield Marketing Studio: https://higgsfield.ai/blog/new-marketing-studio-higgsfield

## Implementation

Adds `server/campaign-margin-aware-routing.mjs`, a deterministic wrapper around the existing `routeVideoModel` engine.

Each server-resolved candidate must supply:
- Exact provider/model identity, enabled provider/model state, ready adapter and capability metadata.
- A non-billable USD provider estimate.
- A current customer quote with an expiry no more than 60 minutes away.
- Customer price plus explicit payment-fee, support-reserve and other-variable-cost amounts.
- An immutable, verified provider rate-card snapshot with source fingerprint, source-check time, effective period and version.
- Recent measured quality and reliability evidence; latency evidence is required when latency optimization is selected.

The evaluator calculates:
`contribution = customer price − provider cost − payment fee − support reserve − other variable cost`

`contribution margin = contribution ÷ customer price`

Candidates below the configured minimum contribution margin, with stale/unverified pricing, stale evidence, excessive failure rate or insufficient quality are excluded. Remaining candidates are passed to the existing capability-, allowlist-, denylist- and budget-aware video model router.

The response includes the selected model, cost, customer price, variable cost breakdown, estimated contribution, margin basis points, quote expiry, rate-card version/fingerprint and candidate exclusion reasons.

## Guardrails

- The new function is pure/advisory. It does not fetch rate cards itself; the caller must provide server-resolved evidence.
- It never creates a quote, calls a provider, reserves a provider budget, deducts customer credits, creates a generation job or publishes an asset.
- Customer approval is required before the existing quote approval and reservation path can run.
- Provider prices are not assumed from model names or web marketing pages.
- Rate-card source evidence is bounded by its recorded freshness policy and current effective dates.
- Quality/reliability metrics require minimum sample counts, timestamps and evidence references.
- The score is directional, not a promise of output quality or delivery.

## Acceptance tests

- Lowest-cost candidate that still meets the margin floor wins under cost optimization.
- Stale, mismatched and unverified rate cards are excluded.
- Missing, expired or excessively long customer quotes are excluded.
- Stale quality/reliability evidence, weak quality and high failure rates are excluded.
- Quality and latency optimization honor measured evidence.
- Invalid policies and non-positive customer pricing fail closed.
- All results explicitly report zero provider calls, reservations and deductions.

## Runtime composition still required

The authenticated campaign API now exposes GET/POST `/api/core-postgres/projects/:projectId/campaigns/:campaignId/routing`, persists recommendation evidence in the existing workspace document, checks project role and workspace revision, and requires an approved variant. It accepts an injected `resolveRoutingCandidates` server callback. The current `server/index.mjs` composition has not yet supplied that callback, so the route remains safely disabled at runtime until authoritative rate-card, customer-credit quote and reliability-evidence resolution are wired. Do not enable the route with browser-supplied financial evidence or fabricate metric timestamps. The customer studio UI and explicit approval-to-reservation handoff remain follow-up work.

## Rollout

Draft PR only. Do not merge or enable provider routing until exact-head CI passes and tenant-safe PostgreSQL staging acceptance verifies candidate resolution, quote expiry, workspace revision conflicts, customer approval, reservation idempotency and zero execution before approval.
