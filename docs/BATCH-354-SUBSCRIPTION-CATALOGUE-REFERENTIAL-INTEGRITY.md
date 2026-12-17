# Batch 354 — subscription catalogue referential integrity

Date: 17 December 2026  
Target: canonical staging integration branch  
Status: implementation submitted for exact-head CI

## Change

The trusted public subscription catalogue now rejects two integrity failures before exposing checkout options:

1. Duplicate database plan IDs, even if the duplicate rows use different plan codes or versions.
2. Provider-price records whose plan ID is absent from the trusted catalogue input.

These checks complement the existing plan-code/version uniqueness and price constraints. They prevent an ambiguous plan identity or orphaned Paddle/Pesapal price from being silently attached, omitted or presented inconsistently.

The price catalogue now supports one Paddle price per plan and currency (USD, EUR or GBP) while exposing a deduplicated provider list to the customer UI. The same Paddle price identifier cannot be assigned to multiple plans, and duplicate plan/provider/currency rows remain rejected. Pesapal remains UGX-only under its current adapter contract.

## Tests

Added regressions for duplicate plan IDs and unknown provider-price references. Existing tests continue to cover immutable plan snapshots, effective dates, provider currency/identifier rules, duplicate provider prices, unpublished credit allowances, and untrusted browser-shaped fields.

Run:

```sh
node --test server/tests/subscription-plan-catalogue.test.mjs
npm run verify:commercial-economics
npm run verify:subscription-economics
```

## Commercial and safety boundary

This is a catalogue validation change only. It does not publish credit allowances, modify customer entitlements, grant credits, enable checkout, call payment providers, or activate paid generation. No database migration, hosted write, paid infrastructure, production merge or deployment is included.
