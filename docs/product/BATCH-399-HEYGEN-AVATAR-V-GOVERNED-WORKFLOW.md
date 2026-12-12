# Batch 399 — governed HeyGen Avatar V workflow support

## Scope

Adds HeyGen Avatar V as a second explicit model option alongside Avatar IV in the durable Neon video workflow.

## Request contract

- Avatar V requires a caller-selected HeyGen avatar-look ID (the look-level identifier used by HeyGen as `avatar_id`) and a separate reference-look ID.
- The immutable provider request includes `engine.type=avatar_v`, `reference_look_id`, and the explicit `more_blinking` setting.
- Avatar V keeps the selected script, voice, duration, resolution, aspect ratio and motion prompt bound to the request hash.
- Avatar IV remains image-asset based and retains its existing image-consent requirement and expressiveness controls.

## Identity and consent

- The project-scoped identity authorizer receives the selected avatar ID, reference-look ID and required API engine.
- Before submission, the adapter reads both selected look records from HeyGen `GET /v3/avatars/looks/{look_id}` and requires completed metadata with `supported_api_engines` containing `avatar_v`.
- A look that has consent but does not declare Avatar V engine eligibility is rejected before any provider request.
- User-supplied avatar or look IDs are never silently substituted.

## Provider registration and pricing

- Existing `HEYGEN_VIDEO_MODEL=avatar-iv` configuration remains compatible.
- Staging can explicitly register both models with `HEYGEN_VIDEO_MODELS=avatar-iv,avatar-v`. The legacy `avatar-v3` provider registration remains accepted for existing non-workflow execution.
- Avatar V uses its own provider/model key and requires a separately verified USD rate card; Avatar IV pricing is never reused.
- The workflow quote records duration, resolution, exact model and immutable pricing snapshot before approval.

## Verification

Tests cover deterministic request hashing, selected avatar/look binding, engine eligibility and consent rejection, provider payload construction, model-picker exposure, explicit dual-model registration and independent Avatar V quote resolution.

## Safety

No HeyGen generation is submitted by this change. Provider and remote-execution gates remain opt-in. No credentials, consent records, rate cards, migrations, production deployments, storage changes or paid infrastructure are created.
