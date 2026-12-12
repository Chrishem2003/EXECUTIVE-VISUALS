# Batch 191 — Dedicated Neon video-transformation worker

## What this batch connects

This batch adds a dedicated `video.transform` worker path over the existing Neon durable queue, transformation plan/task repository and governed execution engine.

- Claims only `video.transform` jobs, separately from `video.generate`.
- Requires the exact staging branch plus explicit staging, worker, gateway and remote-execution gates.
- Uses the per-attempt queue lease token for heartbeat, lease assertions and atomic finalization.
- Rechecks owner/project authorization before execution and before private input preparation, provider submission, polling, download, visual QA, actual-cost reconciliation, private publication and customer-credit settlement.
- Executes only the adapter ID frozen into the approved plan.
- Uses the durable task ID as the private-publication idempotency key.
- Persists actual provider cost and QA evidence in the Neon transformation task ledger.
- Requires idempotent customer-credit settlement with a durable ledger-entry receipt before the queue job is finalized as succeeded.
- Defers explicitly recoverable interruptions, quarantines ambiguous provider submissions and unsafe/uncertain outcomes, and never re-submits a task whose provider submission state is unknown.
- Exposes readiness, start/stop and an owner/project-authorized `submitApprovedTransformation` queue operation from the isolated Neon runtime.

## Replay and recovery correction

A completed task replay now reloads its persisted output asset, actual-cost evidence, currency and QA evidence from the durable task record. It does not return a success receipt with missing cost data. The repository releases its in-memory lease context when a task reaches a terminal state.

## Tests

```sh
npm run verify:transformations
node --test server/tests/neon-staging-runtime.test.mjs
```

Coverage includes successful completed-task replay, full worker execution, authorization gates, ambiguous provider submission quarantine, recoverable polling interruption, customer-credit settlement recovery, runtime composition and approved-plan queue dispatch.

## Explicit boundary

This batch provides the dedicated worker and its isolated Neon runtime composition. It does not activate any provider, apply the Neon migration, create paid infrastructure, enable remote execution in a deployed environment, or deploy a worker process. The host must supply a verified transformation adapter, private media I/O, visual-QA implementation, authoritative cost resolver, idempotent customer-credit settlement and authorization callbacks. The authenticated application endpoint that creates and approves Neon transformation plans remains a separate API integration step.

No secrets, migrations, external provider calls, credits, storage provisioning or production deployments are performed by this batch.
