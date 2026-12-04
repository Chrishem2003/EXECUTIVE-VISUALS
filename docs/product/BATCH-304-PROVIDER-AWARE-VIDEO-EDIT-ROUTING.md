# Batch 304 — Provider-aware video edit routing

## Competitive evidence

The product research for this batch is based on current public provider documentation checked 2026-12-03:

- Higgsfield Editing Room supports moment-level video-to-video edits, edit stacking, source preservation outside the selected segment, comparison views and pre-generation price disclosure. Its published segment constraints vary by editing tool.
- Runway Aleph 2.0 / Edit Studio exposes localized edits for source footage, keyframe-guided controls and a separate finishing pipeline. Runway Dev documents video-to-video edit operations and provider-billed per-step workflows.
- Runway's current model catalog lists multiple video-edit routes, including Aleph 2.0, Seedance 2.5, Kling 4.0 and Gemini Omni Flash variants. Listing a model is not proof that our adapter is implemented or enabled.
- Runway Dev publishes per-second pricing and model-specific reference charges. These are upstream provider prices, not customer credit prices or settlement evidence.

Sources:
- https://higgsfield.ai/blog/higgsfield-editing-room
- https://runway.com/news/introducing-aleph-2-and-edit-studio
- https://dev.runway.com/models/catalog
- https://dev.runway.com/pricing
- https://dev.runway.com/learn/edit-and-finish-video-api

## Implemented

- server/video-edit-route-planner.mjs ranks exact registry-backed source-video edit candidates.
- It requires both videoEdit and videoToVideo capabilities and a registered adapter.
- It enforces model duration and resolution constraints.
- It uses the existing provider-specific local pricing estimator; unpriced or unsupported routes are excluded rather than assigned invented prices.
- It sorts by estimated provider cost and can apply an explicit maximum estimated spend.
- It marks every result as planning-only, non-billable and non-settlement evidence.
- Authenticated POST /api/video-edit-route-advisor exposes the planner with a per-user rate limit.
- Unit and HTTP integration tests cover route eligibility, pricing, budget behavior and the no-execution boundary.

## Explicit limitations

This is a planning comparison, not a provider activation. Provider and model registry entries remain disabled. An estimated route is never permission to execute. Execution still requires a fresh server-side quote, request-bound user approval, spend reservation, a verified worker, owner-scoped source asset resolution, private output ingestion and settlement reconciliation.

The planner does not claim to predict visual quality, identity consistency or latency. These need measured benchmark evidence before being used as ranking signals.

## Verification

npm run verify:video-edit-route-planner

The authenticated API integration is also included in npm run verify:video-model-advisor.
