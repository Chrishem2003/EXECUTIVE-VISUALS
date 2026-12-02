# Batch 204 — Real Neon Aleph 2.0 transformation composition

## Scope

This batch closes the missing default dependency bundle for the durable Neon `video.transform` worker. The dedicated worker's existing provider factory now exposes `transformationDependencies`, which its startup path consumes without requiring a hand-built adapter/media/QA object.

The new composition uses:

- The direct Runway cloud adapter pinned to model `aleph2`.
- Runway's `POST /v1/video_to_video` task path and ephemeral uploads.
- The existing Neon-backed private asset repository and owner/project authorization.
- The existing private video output ingestor, including HTTPS host allowlisting, bounded downloads, media validation and private asset creation.
- The durable transformation task/submission ledger and lease-fenced Neon worker.
- Exact terminal task-cost evidence; estimated cost and organization aggregates are not actual cost.
- Technical output QA using server-side ffprobe metadata and a deterministic SHA-256 evidence record.

## Composition

When `RUNWAY_ALEPH2_TRANSFORMATION_ENABLED=true`, the Neon provider factory:

1. Requires the existing staging runtime, worker, gateway and remote execution gates.
2. Requires the Runway API key and explicit `RUNWAY_OUTPUT_HOSTS` allowlist.
3. Creates one shared source resolver, output ingestor and exact task-cost resolver.
4. Creates the direct `aleph2` Runway cloud adapter and wraps it in the durable transformation contract.
5. Builds the private media I/O and technical QA dependency bundle.
6. Exposes that bundle as `provider.transformationDependencies`; the dedicated worker process consumes it through its existing dependency-factory seam.

The worker remains default-off. Setting only the Aleph flag does not start it. Both `NEON_VIDEO_TRANSFORMATION_WORKER_ENABLED=true` and all pre-existing Neon worker/database/storage gates are still required.

## Source and output boundaries

- Source video and keyframes are loaded only by owner/project-scoped private asset IDs through an authorization-checked internal asset lookup; the public asset projection continues to omit storage paths and bucket details.
- The resolver probes source media before ephemeral upload. Aleph 2.0 inputs must be 2–30 seconds, no more than 30 FPS and no larger than 1080p.
- At most five timestamped keyframes are accepted; their timestamps are converted from normalized plan positions to source-video seconds by the existing transformation executor. Generic reference-asset collections are rejected rather than silently ignored by this model adapter.
- Provider output URLs are checked against the explicit host allowlist and downloaded to private storage; provider URLs are never persisted as user-facing asset URLs.
- This first composition deliberately supports MP4 output only. Other Runway output formats have different credit surcharges and are rejected until their quote, submission, ingestion and validation paths are implemented together.
- Publication re-reads the durable private asset metadata and verifies project scope, object path, byte count and SHA-256 against the physical Neon object before returning a private asset receipt.
- Outputs that fail technical QA or private publication are tombstoned through the existing asset cleanup path while the worker still holds its lease; storage-removal failures enter the existing cleanup outbox. A published output is never deleted after a lease-loss settlement race.
- Technical QA probes source and output and verifies duration, dimensions, frame rate and frame count. This is media-integrity QA, not a claim of semantic approval; visual/content review remains a separate product approval step.

## Financial controls

- A fresh, non-billable quote is bound to the approved request hash, adapter, model, estimate and currency.
- Customer credits are reserved before the provider POST.
- The existing durable submission intent and `evjob:<job-uuid>` tag gate one provider POST.
- Only the exact terminal task's explicit `cost.credits` is accepted as actual provider cost.
- If terminal task-level cost evidence is missing, settlement remains unresolved and customer-credit holds are not silently released.
- Provider usage reports remain aggregate variance evidence, not per-task settlement evidence.

## Required configuration

All values remain server-side and default off:

- `RUNWAY_ALEPH2_TRANSFORMATION_ENABLED=false`
- `NEON_VIDEO_TRANSFORMATION_WORKER_ENABLED=false`
- `RUNWAY_API_KEY` or `RUNWAYML_API_SECRET`
- `RUNWAY_VIDEO_ALLOW_REMOTE=false` until explicitly approved
- `RUNWAY_OUTPUT_HOSTS=` must be populated with the verified output host allowlist
- Existing Neon worker database and private object-storage credentials/gates

Never commit secret values. No credentials are created or rotated by this batch.

## Validation

Run:

```sh
node --test server/tests/runway-aleph2-transformation-adapter.test.mjs
node --test server/tests/neon-aleph2-transformation-dependencies.test.mjs
node --test server/tests/neon-video-transformation-worker.test.mjs
node --test server/tests/cloud-video-transformation-executor.test.mjs
node --test server/tests/neon-staging-runtime.test.mjs
```

Then validate the full CI suite on the exact PR head. A passing unit suite does not prove a real provider task, private storage round-trip, tenant-isolation acceptance or a live PostgreSQL restore. Those remain separate staging acceptance gates.

## Rollout safety

- No migrations are applied by this batch.
- No production service, deployment setting or environment secret is changed.
- No paid provider generation is performed.
- No production database, storage bucket or worker is provisioned or modified.
- The PR remains draft until exact-head CI and disposable PostgreSQL integration evidence pass.
