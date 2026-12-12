# Batch 189 — Governed video-transformation executor

## Implemented

Adds `server/cloud-video-transformation-executor.mjs`, a worker-side executor for an already approved transformation plan.

The executor requires:
- Authenticated owner, project, job and lease-token identity.
- A plan whose approved adapter, estimate, currency and budget match the queued request.
- Private source/reference resolution through an injected media repository.
- A registered adapter whose declared operations, preservation guarantees, duration and reference limits satisfy the request.
- An atomic durable task reservation before provider submission.
- Lease checks before provider submission and every durable state transition.
- An explicit unknown-submission state to prevent duplicate provider POSTs after ambiguous timeouts.
- Provider polling and output retrieval through the selected adapter.
- Passing visual-QA evidence before any output publication.
- Exact actual-cost evidence in the approved currency, bounded by the approved budget.
- A private owner/project-scoped publication receipt before task success is recorded.

## Tests

```sh
node --test server/tests/cloud-video-transformation-executor.test.mjs
```

Coverage includes successful execution, visual-QA rejection, cost-over-budget rejection, ambiguous provider submission, lease loss and unsupported preservation.

## Integration boundary

This batch supplies and tests the governed executor contract. It does **not** yet register the executor in the production cloud worker, add the `video.transform` queue type, wire the transformation submit endpoint, or provision/apply cloud schema. The transformation endpoint therefore remains fail-closed until those separate integration and staging-acceptance steps are complete.

No provider calls, credits, migrations, storage provisioning, secrets or deployments are performed by this batch.
