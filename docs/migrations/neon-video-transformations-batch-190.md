# Batch 190 — Durable Neon video-transformation plans and tasks

## Delivered

This batch adds a PostgreSQL persistence boundary for video transformations alongside the existing isolated Neon worker queue.

### Durable schema

- `video_transformation_plans` stores immutable owner/project-scoped source references, operation, prompt, duration, rights/subject-consent attestations, preservation constraints, SHA-256 request hash, idempotency key and explicit cost/adapter approval snapshot.
- `video_transformation_tasks` stores one idempotent execution attempt per plan/request hash, queue job identity, adapter, provider task identity, provider state, private output asset identity, actual cost and independent QA/cost evidence references.
- Both tables are inaccessible through direct API/worker table grants. Mutations use narrow SECURITY DEFINER functions with fixed search paths.

### RPC guarantees

- Plan creation validates source and reference assets against the private Neon workflow asset registry and exact owner/project scope.
- Plan approval requires a known estimate, covering approved budget, currency, adapter and capability.
- Task reservation requires the exact active `video.transform` queue job, worker, fencing token, owner and project.
- Every task transition re-checks the active, unexpired job lease and performs compare-and-set state transitions.
- Ambiguous provider submission has a durable `submission_unknown` state; it is not silently retried.
- Success requires a private, ready, same-tenant video asset, exact actual-cost evidence, cost within approved budget and passing visual-QA evidence.
- Read APIs require explicit owner and project scope.

### Server repository

`server/neon-video-transformation-repository.mjs` exposes plan creation/approval/read, lease assertion and task methods compatible with the Batch 189 executor contract. It validates UUIDs, hashes, budget values and database receipts. Task mutation methods require the lease context established by durable reservation.

### Verification

```sh
npm run verify:transformations
```

The command includes the existing transformation contract/plan/readiness tests, Batch 189 executor tests and new Neon repository/migration contract tests.

## Deliberate integration boundary

This batch creates the durable Neon data and repository contracts. It does **not** yet:
- enqueue `video.transform` jobs from the authenticated API;
- compose this repository into the Neon staging runtime;
- register the executor in the cloud worker's supported job types;
- activate any provider adapter or remote execution gate;
- apply migration 0019 to the connected Neon branch.

Those are the next integration and staging-acceptance steps. The executor remains unavailable for production work until those steps and full acceptance checks pass.

## Safety

- Migration 0019 is source-controlled only; no database was changed.
- No secrets or environment variables were read or modified.
- No provider calls, credits, uploads, storage provisioning or deployments were performed.
- No PR was merged and no production system was changed.
