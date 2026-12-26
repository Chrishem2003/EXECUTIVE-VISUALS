# Batch 384 — campaign tracking destination integrity

## Customer and business risk
Campaign launch readiness previously counted every HTTPS URL as a valid measurement destination. That included local-only hosts and IP literals. It also treated two different URLs mapped to the same channel/template as complete coverage. This could produce an apparently complete launch checklist while campaign measurement was misrouted or ambiguous.

## Delivered
- Accept only HTTPS tracking links with no embedded credentials and no localhost, local, internal or IP-literal host.
- Treat multiple distinct destinations for one channel/template as ambiguous and require review.
- Treat exact duplicate URLs as idempotent rather than as conflicting mappings.
- Report invalid/local links and conflicting mappings in the tracking gate detail.
- Bound supplied tracking-link input to 200 entries.
- Preserve the advisory boundary: tracking readiness can request human review but never grants publication approval.

## Verification
```sh
node --test server/tests/campaign-launch-readiness.test.mjs server/tests/campaign-tracking-links.test.mjs
npm run typecheck
npm run build
```

Exact-head CI is required before acceptance. No tracking requests are fetched, no analytics are fabricated, no campaign is scheduled or published, and no provider credits, budgets, customer data, migrations, production settings or paid infrastructure are changed.
