# Batch 355 — expiry-aware production entitlement gate

Date: 17 December 2026  
Target: canonical staging integration branch  
Status: submitted for exact-head verification

## Finding

The shared production entitlement evaluator accepted any subscription with status `active` or `trialing` when the plan snapshot allowed AI generation. Unlike the trusted subscription reader, this evaluator did not independently require a verifiable, unexpired billing period or a valid versioned plan identity. Any caller passing an expired or malformed subscription snapshot could therefore receive an allow decision from this helper.

## Change

- Require a syntactically valid plan code and positive version.
- Require a parseable `current_period_end` later than the supplied server clock for both active and trialing subscriptions.
- Fail closed when the billing period or clock cannot be verified.
- Accept the existing snake_case database fields and the corresponding camelCase server representation.
- Return the verified plan identity and expiry in the allow result.
- Add regression coverage for expired active plans, expired trials, missing periods, malformed plan identities and the valid trial boundary.

## Verification

```sh
node --test server/tests/customer-credit-economics.test.mjs
npm run verify:commercial-economics
npm run verify:subscription-economics
```

The exact-head full Quality and billing workflows remain required. This PR is not accepted until they complete successfully.

## Safety

This is a server-side authorization hardening change. It does not grant credits, reserve balances, settle provider usage, modify subscriptions, activate checkout, submit provider jobs, apply migrations or deploy production. The existing atomic credit reservation remains a separate mandatory dispatch control.
