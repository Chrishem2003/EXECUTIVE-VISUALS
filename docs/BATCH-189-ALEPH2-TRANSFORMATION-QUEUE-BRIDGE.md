# Batch 189 — Runway Aleph 2.0 transformation queue bridge

## Research findings

The Runway developer API exposes Aleph 2.0 through its `video_to_video` endpoint. The model is designed for in-context edits of a supplied source video and accepts optional timestamped keyframe images. The existing Executive Visuals worker adapter already had an Aleph 2.0 submission path, but the model was absent from the public Runway model catalog, so provider preflight could not select it.

Official references:
- Runway video-to-video endpoint: https://dev.runway.com/endpoints/video_to_video
- Runway model picker documents Aleph 2.0 as a video editing model.

## Delivered

- Added Aleph 2.0 to the verified Runway model catalog with explicit 2–30 second source limits, supported aspect ratios, provider-default resolution and video-to-video input mode.
- Added the `videoToVideo` capability to the Aleph 2.0 profile.
- Added a transformation compiler that verifies the authenticated owner, project, source asset, private source probe, source duration and dimensions before constructing a worker request.
- Maps approved transformation intents (object/person/vehicle/wardrobe/background replacement, object removal, visual restyle, style transfer and relighting) into bounded Aleph 2.0 prompts.
- Converts the preflight operation to the exact worker operation contract (`edit` for technical quote preflight; `video-to-video` for the durable worker snapshot).
- Derives the closest supported output ratio from the server-probed source dimensions.
- Supports up to five private, project-scoped keyframe images with strictly increasing normalized timestamps from 0 to 1. Legacy single reference images are converted to a first-frame guide; multiple untimed legacy references are rejected.
- Re-runs exact provider/model preflight and current source-attributed pricing immediately before queue submission.
- Requires the fresh quote to match the user's previously approved estimate and stay below the approved budget ceiling.
- Creates/reuses an immutable video-generation approval using a deterministic transformation idempotency key.
- Submits only through the already-selected durable cloud/Neon approval dispatch. The dispatch queues work; it does not call the model provider directly.
- Wires `/api/cloud/transformations/:id/submit` to authenticated private source probing, readiness checks and the durable queue bridge.
- Records the resulting video approval ID and queued job IDs on the transformation plan and makes repeat submission idempotent.
- Aligns the cloud transformation operation/preservation allowlists with the core transformation plan contract.

## Cost and safety behavior

- No Runway credit-to-USD conversion is invented. A current source-attributed `runway/aleph2` monetary rate must exist in the server pricing catalog.
- Missing or expired pricing, stale approvals, mismatched source ownership/project, unsupported or untimed references, absent provider allowlisting, unavailable queue dispatch or missing readiness evidence block submission.
- A successful queue receipt explicitly reports `providerRequestsSubmitted:false`; the separately released worker is responsible for provider submission.
- Person replacement still requires the explicit subject-consent confirmation.
- The source media asset is immutable. The worker produces a derivative through the existing private output ingestion path.
- No provider request, credit reservation, migration, paid infrastructure, live storage mutation or production deployment is triggered by this PR.

## Remaining release gates

The cloud transformation readiness report remains fail-closed by default. The production environment must explicitly verify all eight gates before any submission is accepted:

1. Verified Aleph 2.0 adapter and exact provider allowlist.
2. Released asynchronous worker.
3. Verified private storage round-trip and tenant isolation.
4. Durable checkpoints and recovery.
5. Source-attributed cost policy and budget enforcement.
6. Rights and any required subject-consent verification.
7. Frame-level visual QA plus a recorded human review decision before acceptance.
8. Applied cloud schema and RLS.

This PR wires the execution path but does not mark those operational gates as passed. The local-only `/api/transformations/:id/submit` endpoint remains fail-closed; this batch wires the cloud project workflow.

## Verification

- `npm run verify:transformations`
- `node --test server/tests/runway-video-gateway.test.mjs`
- `node --test server/tests/cloud-transformations.test.mjs\n- `node --test server/tests/transformation-video-dispatch.test.mjs``
- `npm run typecheck`
- `npm run build`
