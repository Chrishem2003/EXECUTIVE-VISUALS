# Batch 318 — Intelligent Production Control Centre

## Competitive research

Current creative-production platforms are converging on three patterns:

- Higgsfield Cinema Studio: production-level cinematography controls, reusable cast/location/prop references, multi-model shot generation and team collaboration.
- Runway Workflows and Media Router: reusable multi-step model pipelines, per-task model selection and cost/quality/latency routing.
- Adobe Firefly and Premiere: generative media inside an editable multitrack timeline instead of a disconnected generation-only surface.

Executive Visuals should combine those production patterns with stronger customer-level governance: versioned policies, hard per-generation ceilings, modality budgets, explicit model restrictions, benchmark evidence and immutable decision history.

## Implemented in this batch

### Versioned policy registry

- Owner-scoped immutable policy versions with draft → published → retired lifecycle.
- Policy objectives: cost, quality or latency.
- Exact provider/model allowlists and denylists; contradictory policies are rejected.
- Separate image, video and audio policy budgets.
- Each modality policy stores enabled/disabled, maximum per-generation USD, configured monthly USD limit and configured concurrent-job ceiling.
- Quality/latency policies require a precise benchmark ID/version/task-category/task-type scope.
- Published policy versions cannot be edited; create a new version to change settings.
- Policy lifecycle events are SHA-256 hash chained and protected by append-only database triggers.

### Governed dry-run planner

- Loads only a published policy in the authenticated user's own account scope.
- Enforces the video modality enabled flag, allow/deny lists and per-generation cost ceiling.
- Caller-provided cost ceilings can only tighten the policy ceiling, never loosen it.
- Quality/latency objectives load only approved, fresh benchmark scorecards from Batch 317 for the exact published benchmark scope.
- Records every planning decision, policy version, request digest and selected route in an append-only SHA-256 hash chain.
- Returns explicit budget guard status and never submits provider work, reserves credits or approves execution.

### Connected workspace UI

- Adds a dedicated Production Control Centre navigation destination.
- Provides a policy designer for objective, provider/model restrictions and separate image/video/audio budget configuration.
- Lists saved policy versions and supports publish/retire lifecycle actions.
- Provides a video-edit dry-run form bound to a selected published policy.
- Displays the selected route, estimate ceiling and explicit non-execution status.
- Shows recent append-only decision history.

### Authenticated API

- `GET /api/production-routing/policies`
- `POST /api/production-routing/policies`
- `POST /api/production-routing/policies/:policyId/:version/publish`
- `POST /api/production-routing/policies/:policyId/:version/retire`
- `POST /api/production-routing/video-edit-plan`
- `GET /api/production-routing/decisions`
- `GET /api/production-routing/events`

All endpoints are behind the existing authenticated request boundary and scope reads/writes to the current user's ID. Rate limits protect policy changes and dry-run planning.

## Important enforcement boundary

This batch stores modality monthly ceilings and concurrency ceilings as policy configuration, but does not yet enforce cumulative monthly spend or live concurrent-job counts. Those require an authoritative, durable financial usage ledger and queue leases at the execution boundary. The API explicitly reports these as configured but not enforced; they must not be presented as active spending protections.

The current planner is video-edit-specific. Image and audio budgets are persisted for the unified policy model but are not yet connected to image/audio execution routes.

Policy registry persistence currently uses the existing SQLite database connection. It is suitable for isolated staging validation; production rollout must wait for durable PostgreSQL migration, tenant isolation verification and restore testing. Hash chains detect event tampering but require an independently retained checkpoint to detect complete history replacement.

## Verification

`npm run verify:production-routing-policy`

The product verification batch 06 includes the policy registry suite. Also require typecheck, build, API integration tests, security checks and the full product CI workflow before merge.

## Safety

No provider credentials, new paid services, provider activation, customer-credit deductions, external generation requests, production migrations, production deployment or merge are part of this batch.
