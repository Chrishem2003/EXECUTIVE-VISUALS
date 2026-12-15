# Batch 327 — Season-wide production handoff

## User-facing change

Series Producer now offers an **Export season production pack** action on every season. It creates one portable JSON handoff containing all episode shot packages in that season instead of requiring producers to export episodes individually.

The pack includes:
- series identity, premise, production defaults and story bible;
- selected season metadata;
- every episode's complete shot package, including prompts, camera/framing/movement/lens direction, output settings and linked continuity context;
- reference asset IDs inherited from linked story-bible records;
- episode-level continuity coverage and shot-readiness summaries;
- series-wide evidence preflight and season-level aggregate counts for episodes, scenes, shots, runtime, continuity, readiness, blockers and warnings.

## Validation and safety

- The series structure is validated before export.
- The selected season must belong to the active series and contain episodes.
- Every episode shot package must reconcile exactly to its effective runtime.
- Unknown story-bible references fail closed in the underlying shot-package builder.
- The export is planning metadata only: it does not call a generation provider, reserve credits, render media or publish.
- Preflight remains evidence-based; missing rights, source-media, audio, caption, delivery or provider compatibility evidence is not promoted to approval.

## Implementation

- `src/core/series-season-production-pack.ts` builds the season package from the existing validated episode shot-package contract and audits.
- `src/platform/app.ts` adds the season-level export action to Series Producer.
- `server/tests/series-season-production-pack.test.mjs` covers aggregate totals, continuity/reference propagation, invalid plans and no-side-effect guarantees.
- `npm run verify:series` includes the new test.

This batch reuses existing application capabilities and introduces no new infrastructure, provider spend or production deployment.
