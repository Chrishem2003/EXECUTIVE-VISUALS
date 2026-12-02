# Neon durable workflow worker — 2026-11-30

## Scope

This batch adds a lease-fenced worker coordinator for `workflow.execute` jobs. It consumes only that job type, verifies owner/project authorization, checks the immutable snapshot hash against the durable execution record, validates the graph and checkpoints, and persists each node transition through the PostgreSQL workflow repository.

The coordinator is deliberately separate from the existing provider/video worker. It does not claim video jobs, invoke providers itself, publish media, or settle customer credits.

## Safety and recovery contract

- Claims are filtered to `workflow.execute`.
- Every execution is scoped to the claimed job's owner and canonical project.
- The snapshot SHA-256 is recomputed before any node runs.
- Cyclic, malformed, or mismatched graphs are quarantined.
- Node state is checkpointed before and after execution.
- A stable `workflow:<runId>:<nodeId>` idempotency key is supplied to every node adapter. Adapters must pass it through to provider/asset operations before they are eligible for staging enablement.
- Lease renewal runs during node execution; the worker checks the fencing token before and after each node and refuses to checkpoint after lease loss.
- Cancellation is checked between node operations.
- Approval nodes persist `awaiting_approval` and terminate the current queue job. The existing approval RPC creates the next idempotent queue job after a valid approval.
- A node left in `running` after a worker crash can be retried with the same stable idempotency key.

## Explicit limitations

The coordinator accepts an injected `executeNode` adapter. The existing local `workflow-executor.mjs` is SQLite-bound and is not silently reused. A production-ready Neon node adapter still needs to port workspace/asset context, media input/output publication, provider cost evidence, customer-credit reservation/settlement and per-node policy validation.

Therefore `NEON_WORKFLOW_WORKER_ENABLED` remains `false` by default. Enabling it without an explicitly registered node executor fails startup. `NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED` also remains `false`. No production or staging environment variables are changed by this PR.

## Runtime composition

The staging runtime can compose the worker only when all of these are supplied:

- `NEON_WORKFLOW_WORKER_ENABLED=true`
- Dedicated worker identity and project authorization callback
- An explicitly registered `workflowNodeExecutor`
- The Neon worker database role with the migration's worker-only state-transition grants

The worker process factory can receive `createWorkflowNodeExecutor`; the runtime calls it only after composing the live Neon queue, workflow repository and private storage, and it must return the complete production node adapter. No default or mock adapter is supplied.

## Acceptance tests

The new tests cover ordered execution, durable outputs flowing to downstream nodes, stable idempotency keys, unauthorized tenant quarantine, job/snapshot scope mismatch, approval pause, lease loss fencing, cycle quarantine and recovery of an interrupted running checkpoint.

## Batch 15 — first real Neon node adapter

`server/neon-workflow-node-executor.mjs` is now wired into both the isolated Neon runtime and dedicated worker-process defaults. It executes only deterministic `text`, `prompt`, `merge` and `batch` nodes, maps dependency ports from durable upstream outputs, bounds output sizes, and asserts the worker lease before and after evaluation.

This adapter intentionally does not call providers, read local media paths, or reuse the SQLite workflow executor. Approval nodes remain controlled by the durable approval/checkpoint path. All other node kinds (including image/video generation, voice, asset upload/reference, knowledge search, timeline, and media processing) fail closed as blocked until their own Neon asset authorization, private-object transfer, approval policy, provider idempotency, budget reservation and actual-cost settlement adapters are registered.

This is a real but deliberately limited execution slice. It does not make customer generation ready and must not be treated as completion of the full creative node catalogue.

## Batch 15 — private workflow asset registry

Migration `0016_durable_workflow_asset_registry.sql` adds a Neon metadata registry for private workflow assets. Each record is immutable by asset ID and bound to an owner, canonical project, and object path under `owner/project/asset/`. The registry records media type, byte size, SHA-256 and bounded metadata; it exposes only narrow SECURITY DEFINER RPCs with API/worker role grants and no direct table grants.

The workflow node adapter now supports `upload` and `reference` nodes when the asset repository and private object storage are composed. It resolves the asset using the claimed job's owner/project IDs, verifies the private object bytes against stored size, media type and SHA-256, and returns only the internal asset ID and safe metadata (never a public URL). An integrity mismatch attempts to quarantine the metadata record and blocks the run.

The migration is additive and has **not** been applied to staging or production by this code change. The migration runner will include it in sequence after 0015 when an operator explicitly runs the approved staging migration process. Worker and dispatch gates remain disabled by default.

The upload/reference adapter now requires both the claimed queue job and immutable execution record to carry the same valid owner and project UUIDs before it queries the asset registry. Missing, personal-workflow, or mismatched scope context fails closed before asset lookup or object storage access.
