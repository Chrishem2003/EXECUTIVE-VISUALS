# Batch 228 — Neon worker shutdown and operational log safety

## Verified scope

The existing isolated staging worker already requires:
- the explicit worker-process and staging-runtime gates;
- the approved Neon staging project and branch;
- a separate pooled worker database role;
- separate branch-scoped private Object Storage credentials;
- PostgreSQL queue, financial ledger, and private-storage readiness before starting;
- explicit gates for transformation, workflow, evidence-cleanup, and dubbing workers;
- a runtime shutdown path for SIGINT and SIGTERM.

This batch hardens the lifecycle boundary rather than provisioning another service.

## Changes

1. Shutdown remains idempotent: concurrent callers share the same shutdown promise, listeners are removed, and runtime close executes once.
2. SIGINT/SIGTERM handlers return the shutdown promise so the shutdown outcome is observable in tests and controlled process handling.
3. Shutdown errors log only a constrained uppercase error code. Raw exception messages are never written to worker stderr.
4. CLI startup failures log only a constrained error code. Database URLs, signed URLs, provider payloads, and credentials must not appear in process logs.
5. Evidence-cleanup events are reduced to an explicit allowlist: component, bounded event type/status/code, claimed/finished booleans, and a nonnegative failure count. Arbitrary event fields, object paths, messages, and secret-shaped values are discarded.
6. A dedicated test command is available: `npm run verify:neon-worker-shutdown`.

## Validation coverage

- Concurrent shutdown callers receive the same promise and close the runtime exactly once.
- SIGTERM drains the runtime and removes both signal listeners.
- A synthetic database connection error containing a secret marker is not emitted to logs.
- Evidence-cleanup event logs retain safe operational fields but discard arbitrary payload data and secret-like fields.

The existing `verify:neon-postgres` suite also includes the worker-process contract tests.

## Deployment and cost boundaries

No Render service is created or modified. No paid worker compute is approved or provisioned. The existing embedded staging worker remains disabled unless its explicit runtime gates are set. Production remains outside this batch.

The separate Render production auto-deploy blocker remains tracked in Issue #1039. The connected production service must be switched to manual deployment and re-read before production-bound merges; this repository change does not change that Render setting.

## Completion criteria

- Targeted worker lifecycle tests pass.
- Existing Neon/PostgreSQL worker tests pass.
- CI checks pass on the exact PR head.
- No service deployment, credential rotation, schema migration, or paid resource creation is part of this batch.
