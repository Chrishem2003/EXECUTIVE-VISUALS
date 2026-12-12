# Neon workflow provider cost estimator

Batch 251 adds a deterministic quote-node adapter backed by explicitly resolved, versioned provider rate cards. It does not call a provider, create an approval, debit credits or submit a generation.

## Runtime composition

Pass both callbacks to `createNeonStagingRuntime`:

- `workflowDescribeProviderNode(context)`: maps the immutable workflow node to `{ provider, model, currency, request, usage }`. The callback is the provider-specific request/schema adapter and must not perform a provider submission.
- `workflowProviderRateCardResolver({ provider, model, currency, at })`: returns one exact rate card from the trusted server-side rate-card catalogue. It must not silently substitute a different model or currency.

The runtime composes these callbacks into `workflowProviderCostEstimator`, then injects that estimator into the existing immutable quote service. Both callbacks are required together. A custom `workflowQuoteNode` and the built-in rate-card integration are mutually exclusive.

## Supported billable quantities

The estimator prices only explicitly supplied quantities:

| Usage field | Rate-card field |
|---|---|
| `inputTokens` | `inputPerMillionMinor` |
| `outputTokens` | `outputPerMillionMinor` |
| `imageCount` | `imageUnitMinor` |
| `outputVideoSeconds` | `videoSecondMinor` |
| `renderSeconds` | `renderSecondMinor` |
| `referenceVideoSeconds` | `pricingDimensions.referenceVideoSecondMinor` |
| `inputVideoSeconds` | `pricingDimensions.inputVideoSecondMinor` |
| `audioSeconds` | `pricingDimensions.audioSecondMinor` |
| `requestCount` | `pricingDimensions.requestUnitMinor` |

Rates are integer minor units in USD. Token and count quantities must be integers; time quantities support up to six decimal places. Missing rates for requested dimensions fail closed. A rate card may include `pricingDimensions.minGenerationMinor`; the estimate applies that minimum to each generation after summing its billable lines.

## Rate-card trust requirements

The resolver must return an exact provider/model/USD rate card with:

- a non-empty version and a currently effective interval;
- a SHA-256 source fingerprint and a source reference;
- a valid source type and matching verification status;
- an evidence timestamp;
- for `provider_pricing`, a linked HTTPS source checked within the configured freshness window (30 days by default);
- for `provider_contract`, `contract_attested` status; or
- for `admin_verified`, `admin_attested` status.

Public pricing freshness can be changed through `workflowProviderRateCardMaxAgeDays` (1–365). Currency conversion is deliberately unsupported; the Neon workflow quote path remains USD-only.

## Immutable evidence

Each estimate returns the amount plus a pricing evidence record. The quote service validates the rate-card source, version, evidence digest, cost lines, subtotal, minimum and final amount, then includes that evidence in the immutable provider line and quote hash. This preserves the exact pricing basis used for admission and supports later reconciliation.

The source fingerprint identifies the referenced evidence; it does not prove that the source bytes were independently fetched or cryptographically verified by this adapter. The resolver must be backed by the authoritative admin-managed rate-card catalogue and its evidence review process.

## Operational boundaries

- No provider API calls or credentials are required to estimate.
- No approval is issued by the estimator; the existing exact-scope Neon approval resolver is still mandatory.
- No customer credit reservation is created until the existing atomic financial admission path succeeds.
- A forecast is not an invoice or provider-confirmed quote. Actual provider cost must still be reconciled from verified usage/invoice evidence after execution.
- Taxes, FX, discounts and any provider-specific billing rule not represented in the rate card are excluded; missing dimensions fail closed rather than being guessed.
