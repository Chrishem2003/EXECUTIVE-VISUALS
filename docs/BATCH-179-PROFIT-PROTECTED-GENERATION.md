# Batch 179 — Profit-protected generation economy

**Status:** Staging implementation in progress. No provider is enabled and no production financial policy is changed.

## Decision

Do not copy provider-specific billing logic into each adapter. Keep one server-owned commercial pricing policy in front of the existing provider quote, budget approval, customer-credit reservation, durable queue and financial settlement systems. Provider cost, customer selling price, payment-processing cost, customer credits and realized gross profit are distinct values.

## Commercial price

For verified provider cost (C), per-job operating cost (O), payment fee rate (f), fixed payment fee (F), and target gross margin (m):

[
P = \frac{C + O + F}{1 - f - m}
]

The customer price is rounded upward to USD micros, then converted to credits using the configured integer credits-per-USD policy with ceiling rounding. The price must also satisfy the server-owned minimum markup. Unknown/expired rate cards, missing credit conversion, invalid margin policy or unsafe prices block execution.

## Required execution sequence

1. Authorize owner, project, assets, rights and operation.
2. Resolve exact model and operation rate card with source and expiry.
3. Calculate provider cost estimate and customer selling-price/credit estimate, plus the maximum customer-credit exposure at the approved provider-spend ceiling.
4. Bind the request hash and provider-cost budget; atomically reserve the customer's maximum selling-price credits (computed from the full approved provider-spend ceiling, operating overhead, payment fees and target margin) with the job-scoped `reserve_generation_credits` RPC before any paid submission. Persist the exact commercial-policy snapshot and rate-card version with the submission ledger so a worker restart or later price change cannot reprice an in-flight job. The reservation is idempotent across worker retries and requires an active AI-generation entitlement.
5. Submit exactly once through the durable provider worker only after the customer-credit reservation succeeds.
6. Persist provider task identity; reconcile callback/poll results idempotently.
7. Ingest output privately and validate ownership.
8. Settle provider spend from authoritative provider usage/invoice evidence; settle customer credits using the approved commercial policy and actual usage. Actual settlement is priced from verified usage using the exact persisted rate-card version and commercial-policy snapshot, and must fit within the maximum exposure reserved before submission; unused reserved credits are refunded by the settlement RPC. An unexpected over-cap amount remains quarantined for reconciliation.
9. Release unused reservation only after an operator verifies authoritative provider evidence that no charge was incurred; ambiguous outcomes retain the reserve and enter reconciliation.
10. Record realized provider cost, customer revenue, payment costs and gross margin.

## Safety and rollout

- Provider estimates are never settlement evidence.
- Replicate, Google Veo and HeyGen require commercial preflight, maximum-exposure customer-credit reservation and evidence-based settlement. FAL and Luma are fail-closed at the worker boundary until exact-model commercial preflight is implemented. Runway requires a consumed approved workflow quote with its linked customer-credit reservation; its router-specific margin policy still needs exact routed-provider/model binding before paid production.
- Do not apply a generic rate across models, endpoints, dimensions or units.
- No automatic paid fallback or model substitution.
- Customer credit pricing must not be inferred from provider cost alone.
- If reservation fails for insufficient credits, no provider submission is made. If settlement cannot be reconciled or the wallet cannot cover a verified overage, keep the job and reservation for operator reconciliation; do not fabricate a refund or silently make the wallet negative.
- Subscription and promotional allowances remain separate entitlements; they do not change the unit economics of a generation.
- Add spend caps, per-job limits, rolling limits and admin-only policy changes before live generation.
- Keep BFL disabled until official endpoint/model billing units, current rate evidence, private output ingestion, failure/replay tests and staging acceptance are complete.
- Do not enable paid Runway production on the assumption that a provider-cost-to-credit conversion alone is profitable; verify the exact routed model's margin policy and approved maximum customer-credit quote first.
- No production migration, deployment, provider secret, or paid infrastructure change is part of this batch. Neon migration 0011 is source-controlled and included in disposable PostgreSQL CI only; it has not been applied to the connected Neon branch.
