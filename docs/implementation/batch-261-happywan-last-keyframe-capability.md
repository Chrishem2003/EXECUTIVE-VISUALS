# Batch 261 — expose HappyWan last-frame capability accurately

## Finding

The official HappyWan API accepts a first frame, a last frame, or both keyframes for image-to-video. The gateway already constructed and validated first/last keyframe payloads, but its capability descriptor reported `endFrame: false` for every model. Consumers that rely on the capability contract could therefore hide or reject a supported last-frame workflow.

## Change

- Report `endFrame: true` for HappyWan and HappyWan Prime only.
- Preserve the existing default-deny capability for every other model.
- Add regression coverage for both HappyWan tiers, including their existing video-to-video and mixed-media reference capabilities.

## Verification

Exact-head CI is required before merge. This is a capability metadata correction; it does not enable provider execution or change pricing, credentials, billing, storage, migrations, staging resources, deployments or production.

## Source contract

Runway Dev HappyWan API documentation: https://dev.runway.com/learn/happywan-api
