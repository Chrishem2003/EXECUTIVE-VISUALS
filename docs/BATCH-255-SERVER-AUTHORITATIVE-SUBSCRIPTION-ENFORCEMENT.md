# Batch 267 — mandatory server-side subscription entitlement at generation dispatch

## Objective
Prevent new paid video-generation work from being dispatched unless the authenticated account has one unambiguous, current subscription that explicitly grants video generation and the requested provider/model.

## Enforcement
- The entitlement reader resolves the subscription from server-side Supabase data; no browser-supplied plan, entitlement, credit balance or provider/model allowlist is trusted.
- Missing, malformed, expired, ambiguous or unavailable subscription state fails closed.
- `features.videoGeneration` must be explicitly true.
- Each approved shot's provider and model must be present in the trusted subscription's provider/model entitlement arrays.
- The entitlement snapshot is resolved once per submission and reused across all shots.
- Legacy cloud-shot dispatch also requires an explicit host-supplied customer-credit reservation/settlement readiness check; without it, dispatch returns 503 before queue enqueue. This staging integration does not falsely mark that financial boundary ready.
- The same trusted gate applies to the legacy cloud-video generation dispatch and the isolated Neon staging approval dispatch.
- Disabling the deprecated `CLOUD_VIDEO_SUBSCRIPTION_ENTITLEMENTS_REQUIRED` compatibility variable cannot bypass the check; when the generation dispatch feature is enabled, the subscription check is mandatory.
- Replaying a consumed approval remains idempotent and does not create a second reservation.

## Failure behavior
- Missing capability returns 403.
- Ambiguous active subscription returns 409.
- Subscription lookup outage returns 503.
- All checks happen before approval registration or queue enqueue. No provider request is submitted on failure.

## Safety and rollout
- The feature flags remain disabled in staging until the durable Neon runtime, private storage and worker gates are independently accepted.
- The entitlement reader requires verified Supabase server credentials and uses only the authenticated owner identity.
- No database migration, customer payment, credit grant, provider execution, production configuration or production deployment is included in this batch. The legacy cloud dispatch remains blocked until a separate atomic customer-credit reservation/settlement integration is completed.
- Account-wide agency team-seat enforcement and invoice-backed subscription allowance simulation are separate follow-up integrations; they are not claimed as part of this PR.

## Validation
- Unit tests cover trusted reader validation, entitlement failures, provider/model restrictions, replay behavior and fail-closed runtime composition.
- Exact-head GitHub CI and staging smoke checks are required before merge.
# Batch 267 — mandatory server-side subscription entitlement at generation dispatch

## Objective
Prevent new paid video-generation work from being dispatched unless the authenticated account has one unambiguous, current subscription that explicitly grants video generation and the requested provider/model.

## Enforcement
- The entitlement reader resolves the subscription from server-side Supabase data; no browser-supplied plan, entitlement, credit balance or provider/model allowlist is trusted.
- Missing, malformed, expired, ambiguous or unavailable subscription state fails closed.
- `features.videoGeneration` must be explicitly true.
- Each approved shot's provider and model must be present in the trusted subscription's provider/model entitlement arrays.
- The entitlement snapshot is resolved once per submission and reused across all shots.
- Legacy cloud-shot dispatch also requires an explicit host-supplied customer-credit reservation/settlement readiness check; without it, dispatch returns 503 before queue enqueue. This staging integration does not falsely mark that financial boundary ready.
- The same trusted gate applies to the legacy cloud-video generation dispatch and the isolated Neon staging approval dispatch.
- Disabling the deprecated `CLOUD_VIDEO_SUBSCRIPTION_ENTITLEMENTS_REQUIRED` compatibility variable cannot bypass the check; when the generation dispatch feature is enabled, the subscription check is mandatory.
- Replaying a consumed approval remains idempotent and does not create a second reservation.

## Failure behavior
- Missing capability returns 403.
- Ambiguous active subscription returns 409.
- Subscription lookup outage returns 503.
- All checks happen before approval registration or queue enqueue. No provider request is submitted on failure.

## Safety and rollout
- The feature flags remain disabled in staging until the durable Neon runtime, private storage and worker gates are independently accepted.
- The entitlement reader requires verified Supabase server credentials and uses only the authenticated owner identity.
- No database migration, customer payment, credit grant, provider execution, production configuration or production deployment is included in this batch. The legacy cloud dispatch remains blocked until a separate atomic customer-credit reservation/settlement integration is completed.
- Account-wide agency team-seat enforcement and invoice-backed subscription allowance simulation are separate follow-up integrations; they are not claimed as part of this PR.

## Validation
- Unit tests cover trusted reader validation, entitlement failures, provider/model restrictions, replay behavior and fail-closed runtime composition.
- Exact-head GitHub CI and staging smoke checks are required before merge.
# Batch 267 — mandatory server-side subscription entitlement at generation dispatch

## Objective
Prevent new paid video-generation work from being dispatched unless the authenticated account has one unambiguous, current subscription that explicitly grants video generation and the requested provider/model.

## Enforcement
- The entitlement reader resolves the subscription from server-side Supabase data; no browser-supplied plan, entitlement, credit balance or provider/model allowlist is trusted.
- Missing, malformed, expired, ambiguous or unavailable subscription state fails closed.
- `features.videoGeneration` must be explicitly true.
- Each approved shot's provider and model must be present in the trusted subscription's provider/model entitlement arrays.
- The entitlement snapshot is resolved once per submission and reused across all shots.
- Legacy cloud-shot dispatch also requires an explicit host-supplied customer-credit reservation/settlement readiness check; without it, dispatch returns 503 before queue enqueue. This staging integration does not falsely mark that financial boundary ready.
- The same trusted gate applies to the legacy cloud-video generation dispatch and the isolated Neon staging approval dispatch.
- Disabling the deprecated `CLOUD_VIDEO_SUBSCRIPTION_ENTITLEMENTS_REQUIRED` compatibility variable cannot bypass the check; when the generation dispatch feature is enabled, the subscription check is mandatory.
- Replaying a consumed approval remains idempotent and does not create a second reservation.

## Failure behavior
- Missing capability returns 403.
- Ambiguous active subscription returns 409.
- Subscription lookup outage returns 503.
- All checks happen before approval registration or queue enqueue. No provider request is submitted on failure.

## Safety and rollout
- The feature flags remain disabled in staging until the durable Neon runtime, private storage and worker gates are independently accepted.
- The entitlement reader requires verified Supabase server credentials and uses only the authenticated owner identity.
- No database migration, customer payment, credit grant, provider execution, production configuration or production deployment is included in this batch. The legacy cloud dispatch remains blocked until a separate atomic customer-credit reservation/settlement integration is completed.
- Account-wide agency team-seat enforcement and invoice-backed subscription allowance simulation are separate follow-up integrations; they are not claimed as part of this PR.

## Validation
- Unit tests cover trusted reader validation, entitlement failures, provider/model restrictions, replay behavior and fail-closed runtime composition.
- Exact-head GitHub CI and staging smoke checks are required before merge.
