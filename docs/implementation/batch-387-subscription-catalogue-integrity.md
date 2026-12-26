# Batch 387 — subscription plan catalogue integrity

## Customer and revenue risk
The public plan catalogue could accept duplicate plan record IDs across different plan codes, expose multiple simultaneously effective public versions for the same plan code, and silently ignore provider-price rows pointing to missing plan records. It also did not ensure a Paddle price ID identified only one plan. These ambiguities can break checkout mapping, webhook reconciliation and subscription entitlement resolution.

## Delivered
- Require unique plan record IDs across the catalogue.
- Continue requiring unique plan-code/version pairs.
- Reject more than one effective public version for the same plan code at the catalogue clock.
- Preserve sequential historical versions when their effective windows do not overlap.
- Reject orphan provider-price records instead of silently dropping them.
- Require globally unique Paddle provider price IDs across plan mappings.
- Preserve existing provider/currency contract validation and server-authoritative plan/price fields.
- Add regression tests for duplicate IDs, overlapping and sequential versions, orphan prices and duplicate Paddle price mappings.

## Verification
```sh
node --test server/tests/subscription-plan-catalogue.test.mjs
npm run verify:batch:09a
npm run verify:batch:09b
npm run verify:batch:09c
npm run verify:batch:09d
npm run typecheck
npm run build
```

## Safety
Read-only catalogue validation only. No customer subscription mutation, credit grant, checkout activation, provider call, webhook processing, payment, migration, staging write, production change, paid infrastructure or deployment. Proposed plan prices and credit allowances remain unapproved until measured cost evidence and the required approval process are complete.
