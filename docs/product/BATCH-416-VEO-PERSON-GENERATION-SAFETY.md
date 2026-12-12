# Batch 416 — enforce Veo person-generation safety controls

## Scope

Expose and enforce Google's documented Veo person-generation setting at the provider boundary.

## Behavior

- Accept only `allow_adult` and `disallow`.
- Default omitted settings to `allow_adult`, matching Google's documented default.
- Forward the exact validated setting in the provider `parameters.personGeneration` field.
- Reject unsupported values before quote/preflight or remote provider execution.
- Validate optional deterministic seed values as unsigned 32-bit integers (0 through 4294967295) and forward only validated values.

## Verification

Regression tests cover the default, explicit disallow setting, invalid setting rejection and seed boundaries. CI must pass on the exact PR head.

No live Veo generation, provider spending, production migration/deployment, IAM/bucket changes or paid infrastructure is performed.

## Provider reference

Google Cloud, *Generate videos from references*, REST request parameter documentation, last updated 2026-12-01:
https://docs.cloud.google.cn/gemini-enterprise-agent-platform/models/video/generate-videos-from-references?hl=en
