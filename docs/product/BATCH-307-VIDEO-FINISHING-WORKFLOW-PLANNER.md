# Batch 307 — Provider-priced video finishing workflow planner

## Competitive research

Research checked 2026-12-03 against official documentation:

- Higgsfield Editing Room provides localized edits, edit stacking, compare/review and pre-generation credit display: https://higgsfield.ai/blog/higgsfield-editing-room
- Runway's current edit-and-finish guide separates source-video editing from upscaling, frame-rate enhancement, HDR conversion and audio finishing. It recommends upscaling before increasing frame rate and converting to HDR last: https://dev.runwayml.com/learn/edit-and-finish-video-api
- Runway's Aleph 2.0 launch describes localized video edits and source preservation: https://runway.com/news/introducing-aleph-2-and-edit-studio

## Implemented

- A deterministic planner for a 1–3 step finishing chain: upscale, frame-rate enhancement, HDR.
- Enforces safe operation order: upscale → frame-rate enhancement → HDR.
- Uses exact existing Runway published pricing formulas for Magnific Video Upscaler, Enhance Frame Rate and Ruby HDR.
- Computes frame-count-dependent upscale estimates from source duration and verified source frame rate.
- Requires source dimensions, source frame rate and explicit SDR/HDR metadata.
- Rejects HDR conversion for sources already identified as HDR.
- Provides aggregate USD estimate, explicit maximum budget gate, pricing date and per-step formula evidence.
- Adds authenticated, rate-limited POST /api/video-finishing-plan.
- Adds unit tests, authenticated HTTP integration coverage, npm verification script and CI step.

## Safety and limitations

This is a planning-only endpoint. It does not inspect or download source assets, call a provider, reserve credits, create approvals, execute finishing work or mutate the timeline. Submitted media metadata is caller-supplied planning input and must be independently re-probed from an owner-authorized source asset before execution.

The plan references the existing Runway cloud worker adapter, but all remote provider/model availability remains governed by the release registry and existing execution gates. Published provider estimates are not customer credit prices, live quotes, invoices or settlement evidence.

Audio preservation and audio finishing are not priced by this planner; do not represent them as included or free. They remain a separate finishing stage requiring its own verified adapter and pricing contract.

## Verification

- npm run verify:video-finishing-workflow-planner
- npm run verify:video-model-advisor (includes authenticated API integration)
- Standard CI build and typecheck
