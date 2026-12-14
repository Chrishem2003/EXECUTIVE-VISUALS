# Batch 219 — Render worker deployment readiness and cost gate

## Read-only Render inspection (2026-12-02)

The existing Render workspace was inspected without changing services, environment variables or deployments.

| Existing service | Type | Plan | Branch | Auto deploy | Current state |
|---|---|---|---|---|---|
| EXECUTIVE-VISUALS | Web service | Free | main | On | Existing production service; no Render health-check path was configured in the inspected service details |
| executive-visuals-cloud-staging | Web service | Free | feat/batch-178-179-staging-integration-2026-11-30 | Off | Existing staging service; `/api/health` is configured |

No dedicated background worker is currently deployed. Neither returned Free web-service configuration included a persistent disk. Render documents that Free web services have ephemeral filesystems and cannot attach persistent disks; local SQLite/media files must therefore not be treated as durable on these services.

The repository's existing `render.yaml` does not describe the current staging service: it names a different service, uses an older feature branch, sets autoDeploy true, selects the starter plan and declares a persistent disk. Do not sync this blueprint or use it to modify the existing Render services until an owner-reviewed reconciliation is prepared.

## Cost and platform constraint

Render's current documentation states that background workers do not have a free compute plan. The current pricing page lists the smallest non-free compute tier as $7/month for less than 1 CPU and 512 MB RAM; this is a price reference, not an approved configuration or a recommendation for FFmpeg/video workloads.

References:
- https://render.com/docs/background-workers
- https://render.com/docs/free
- https://render.com/pricing

The existing Free web services are not substitutes for a dedicated background worker: free web services can spin down after 15 minutes without inbound traffic, and their local filesystem is ephemeral. They are unsuitable for a continuously polling worker that depends on local media or durable SQLite state. The production service also lacks a configured Render health-check path in the inspected settings; add and verify this in staging before proposing any production service update.

## Worker configuration preflight

The dedicated worker implementation already exists:

- Start command: `npm run start:neon-staging-worker`
- Entry point: `server/neon-staging-worker-process.mjs`
- Requires a separate pooled `executive_visuals_worker_login` database URL.
- Requires separate branch-scoped private Object Storage credentials.
- Requires the canonical private `executive-visuals-media` bucket.
- Requires the exact allowlisted Neon staging branch.
- Does not apply migrations or create Neon resources.
- Remote provider execution is a separate opt-in gate.

Batch 219 adds a non-network preflight function and CLI. It checks Render service type, staging environment, branch, auto-deploy state, worker gates, Neon project/branch/endpoint binding, pooled worker role, separate API/worker credentials, storage branch/bucket and cost approval. It never prints secrets.

Run the contract tests in CI:

```sh
npm run verify:render-neon-worker
```

Run the environment preflight only after the proposed service metadata and protected staging variables have been populated:

```sh
npm run preflight:render-neon-worker
```

Set these deployment metadata variables from the actual proposed Render configuration:
- `RENDER_SERVICE_TYPE=background_worker`
- `RENDER_SERVICE_PLAN` to the selected compute plan
- `RENDER_SERVICE_ENVIRONMENT=staging`
- `RENDER_SERVICE_BRANCH` to a non-production feature/staging branch
- `RENDER_AUTO_DEPLOY=false`

A paid plan remains blocked until the owner explicitly records:
- `RENDER_COST_APPROVED=true`
- `RENDER_APPROVED_MONTHLY_COST_USD` with a positive approved ceiling
- `RENDER_COST_APPROVAL_REFERENCE` with a traceable approval reference

Remote provider execution additionally requires `RENDER_REMOTE_EXECUTION_APPROVED=true`. Do not set these approval variables merely to make the preflight pass.

## Current launch decision

**Deployment status: Not deployed.**

No background worker service has been created. No paid compute, persistent disk, environment variable, credential, deployment or production setting has been changed. The next action is an owner cost decision and a separately reviewed Render service definition. The current staging and production web services remain untouched.
