# Batch 305 — Intelligent Editing Room session planner

## Research basis

Research checked 2026-12-03 against official product and developer documentation:

- Higgsfield Editing Room (published Nov 21, 2026) supports selected time segments, six localized edit tools, edit stacking, parallel edit jobs, history, split/compare/final review modes and pre-generation credit display.
- Runway Aleph 2.0 supports prompt and keyframe-guided editing of source video, with up to five timestamped keyframes and optional ranged edits. Runway's API contract requires keyframes in a ranged request to share the same range declaration.
- Runway's current video-to-video guide describes a separate edit-and-finish pipeline, with source preservation and distinct cost units for finishing operations.

Sources:
- https://higgsfield.ai/blog/higgsfield-editing-room
- https://runway.com/news/introducing-aleph-2-and-edit-studio
- https://dev.runway.com/learn/edit-and-finish-video-api
- https://docs.dev.runway.com/api/

## Implemented

- Deterministic multi-shot edit-session planning for 1–100 operations over a source video up to 10 minutes.
- Eight explicit editing intents: object removal/replacement, person replacement, location change, relight, camera change, prompt edit and restyle.
- Each provider-bound segment is constrained to the currently verified 2–30 second route window.
- Explicit afterEditId dependency ordering for stacked overlapping edits on the same shot; cycles and ambiguous overlap are rejected.
- Up to five keyframe asset references per edit, timestamp validation and consistent optional ranged-edit windows.
- Per-edit provider route and pricing estimates via the existing capability-aware route planner.
- Aggregate estimate and explicit budget gate; no automatic over-budget fallback.
- Authenticated, rate-limited POST /api/video-edit-session-plan.
- Unit tests and authenticated HTTP integration coverage.

## Safety boundaries

Planning only. No source asset is fetched, no timeline is mutated, no provider task is submitted, no credits are reserved and no approval is created. Keyframe IDs are references only; execution must independently authorize each asset against the owner and project and resolve private media through the approved worker path. Live provider quotes, request-bound approval, durable spend reservation, worker readiness and private output ingestion remain mandatory.

## Verification

- npm run verify:video-edit-session-planner
- npm run verify:video-model-advisor (includes authenticated edit-session API test)
- Standard CI build, typecheck and safety suites.
