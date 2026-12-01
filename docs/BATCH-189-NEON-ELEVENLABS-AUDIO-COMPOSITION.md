# Batch 189 — Neon staging ElevenLabs composition

## Purpose

Provide one supported composition boundary for the optional ElevenLabs Dubbing v2 webhook worker. The composition binds the previously separate pieces into one owner-scoped path:

- Batch 178 Neon audio task repository.
- Batch 184/186 webhook inbox, completion lease, heartbeat and output checkpoint repositories.
- Neon staging private asset authorization and short-lived signed URLs.
- Batch 188 FFprobe-backed, deterministic private audio ingestion.
- Explicit owner-approved financial and consent governance.
- ElevenLabs API execution with strict source-host and remote-execution gates.

## Delivered

### Standard composition factory

Added `createNeonStagingElevenLabsAudioAdapter`:
- Requires the isolated Neon staging runtime, dedicated dubbing worker, ElevenLabs audio and remote execution gates, API key and configured Neon private storage origin.
- Requires the full Batch 178 audio repository contract.
- Requires explicit governance callbacks for reserve/approve, actual settlement, release, voice consent and Enterprise entitlement. It deliberately has no free or permissive fallback.
- Resolves source assets through the private asset repository, checks exact owner/project scope, and issues short-lived signed URLs from the configured Neon storage origin only.
- Reads private source bytes only from the same configured storage origin, with redirect blocking, MIME matching and a bounded size.
- Wires project/task persistence, completion leases, renewal, output checkpoints and terminal state transitions to the Neon repositories.
- Routes completed WAV/FLAC output through the verified private audio ingestor from Batch 188.

### Durable project lookup

Added `getDubbingProject` to the Batch 178 audio repository. It returns only a project record scoped by owner UUID, project UUID, provider and exact provider project ID.

### Worker composition handoff

The Neon staging worker now supplies its actual provider/private-asset composition and the customer-credit quote policy to the injected dubbing adapter factory. This removes the previous need for a custom factory to independently rediscover those shared services.

## Security boundaries

- No default or mock financial authorization is supplied.
- Missing governance blocks composition before any provider request or webhook claim.
- Only exact owner/project asset membership is accepted.
- Source URLs must be signed by the configured private Neon storage origin.
- Redirects are rejected and source downloads are bounded.
- No provider request occurs until the adapter's quote, approval and reservation callback succeeds.
- The webhook worker remains opt-in and separate from the video worker.
- No live provider key is read or used by CI tests.

## Verification

```sh
node --test server/tests/neon-staging-elevenlabs-composition.test.mjs
node --test server/tests/neon-batch178-repositories.test.mjs
node --test server/tests/neon-staging-dubbing-worker-process.test.mjs
node --test server/tests/neon-staging-provider-adapters.test.mjs
npm run verify:neon-dubbing-worker
npm run typecheck
npm run build
```

## Explicit remaining dependency

The standard composition is ready to receive a concrete owner-approved audio financial governance implementation. It intentionally refuses to start without `authorizeAndReserve`, `settleActualCost`, `releaseReservation`, `resolveVoice` and `hasDubbingEnterpriseEntitlement`. The next batch must implement and test that durable audio-specific approval/reservation/settlement ledger before the webhook worker can be activated.

No migrations are applied, no paid provider jobs are created, and no production deployment is performed.
