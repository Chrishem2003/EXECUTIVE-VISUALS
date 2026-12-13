# Batch 269 — explicitly gated in-process Neon staging worker

## Purpose

Provide an optional worker execution path using the existing canonical staging Render service, without creating a third Render service. It reuses the dedicated Neon worker composition and all existing provider, authorization, private-storage, PostgreSQL and financial-readiness checks.

## Release gates

The worker remains inert unless both are explicitly set:

- `NEON_STAGING_WORKER_IN_PROCESS_RELEASE_APPROVED=true`
- `NEON_STAGING_WORKER_IN_PROCESS_ENABLED=true`

It also requires the existing isolated Neon branch identity and all three remote execution gates:

- Render service identity must be `RENDER_SERVICE_ID=srv-dbtajsek1f9s73bbe97g` (the existing `executive-visuals-cloud-staging` service).
- `NEON_STAGING_RUNTIME_ENABLED=true` and `NEON_STAGING_BRANCH_NAME=executive-visuals-staging`
- `CLOUD_VIDEO_WORKER_ENABLED=true`
- `VIDEO_GATEWAY_ENABLED=true`
- `VIDEO_GATEWAY_ALLOW_REMOTE=true`

The wrapper refuses production and the `main` branch. It delegates startup to the dedicated worker entrypoint, which checks provider adapters, private object storage, the Neon financial ledger, queue, approvals and worker readiness before polling.

## Operational boundary

- This batch does not change Render environment variables.
- The new release-approval flag is not present in the current staging service environment, so the worker remains disabled after deployment.
- No provider task, generation, live charge, credit grant or database mutation is initiated by the wrapper or its tests.
- No additional Render service is created.
- In-process execution is a low-volume staging smoke-test option, not the recommended production worker topology. A production worker requires a separate capacity and cost review.

## Acceptance

- Disabled by default without explicit release approval.
- Disabled when remote execution gates are closed.
- Rejects production and `main`.
- Starts only through the dedicated worker readiness contract.
- Closes cleanly through the worker lifecycle handle.
