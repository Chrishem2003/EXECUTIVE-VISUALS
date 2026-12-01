# Runway Aleph 2.0 private transformation worker

This worker is opt-in and remains disabled by default. It is composed only when
`NEON_VIDEO_TRANSFORMATION_WORKER_ENABLED=true` and
`RUNWAY_ALEPH2_TRANSFORMATION_ENABLED=true`.

## Required staging configuration

- `NEON_STAGING_RUNTIME_ENABLED=true`
- `CLOUD_VIDEO_WORKER_ENABLED=true`
- `VIDEO_GATEWAY_ENABLED=true`
- `VIDEO_GATEWAY_ALLOW_REMOTE=true`
- `NEON_VIDEO_TRANSFORMATION_WORKER_ENABLED=true`
- `RUNWAY_ALEPH2_TRANSFORMATION_ENABLED=true`
- `RUNWAY_VIDEO_ALLOW_REMOTE=true`
- `RUNWAY_WORKSPACE_USAGE_ENABLED=true`
- `RUNWAY_API_KEY` (server-side secret; never expose it to browser code)
- `RUNWAY_OUTPUT_HOSTS` (comma-separated hostname allowlist for Runway output downloads)
- An isolated Neon private-storage bucket and the existing authorized general video provider configuration

Do not enable the transformation flags until migrations 0020 and 0021 have been
applied and verified in the isolated staging database. The owner/project
transformation credit policy and the matching provider budget policy must both
be enabled by an authorized server-side administrative workflow. Customer
credit accounts must be active and funded.

The workspace usage gate is mandatory. The worker does not substitute a
catalogue price estimate for actual provider usage. Before submission it checks
that the linked Runway workspace usage endpoint is available; after success it
reconciles the exact provider task, tool, transaction IDs, charges, and refunds.
The integration reads the linked-workspace endpoint
`GET /v1/organization/webapp/usage`, scopes the query to the durable provider
submission time, and nets only the exact `taskId` charge/refund rows. Runway
documents this linked-workspace reporting capability for Enterprise
organizations; the real endpoint must return an authorized response before
preflight or submission is permitted. A missing entitlement or denied response
keeps the worker fail-closed.

## Current supported envelope

- Model: Runway Aleph 2.0
- Input: private MP4/MOV/WebM video, 2–30 seconds, maximum 1080p and 30 fps
- Keyframes: up to five private JPEG, PNG, or WebP images with strictly increasing normalized `at` positions (0–1), passed through using Runway's fractional-timeline field
- Untimed reference-image lists: not supported by this adapter
- Output: private MP4 only
- Operations exposed by this adapter: object replacement, background replacement,
  style transfer, visual restyling, and relighting
- Technical QA: private-asset scope, exact provider-task identity, FFprobe
  validation, duration drift, frame rate, dimensions, aspect-ratio preservation, and source-audio retention

Other output formats and reference-image workflows must remain unavailable in
the UI until their complete provider payload, conversion, QA, and billing paths
are implemented and tested.

## Fail-closed behavior

Missing remote-execution gates, API credentials, usage access, output host
allowlist, private source assets, financial policies, or required Neon schema
must prevent submission. Uncertain provider submission and missing cost evidence
must retain reservations for reconciliation rather than silently refunding
credits. A provider-success/output-ingestion-or-QA failure still needs the
separate failed-output cost-recording and administrative resolution workflow;
until that workflow is deployed and verified, keep paid transformation
execution disabled outside isolated staging. No production activation,
database migration, or paid provider call is performed by configuration
documentation alone.
