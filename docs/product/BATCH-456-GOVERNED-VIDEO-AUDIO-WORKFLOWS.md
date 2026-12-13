# Batch 456 — governed video, image, audio and translation workflows

## Objective

Reconstruct the missing provider lifecycle layer from the historical workflow stack onto the current canonical Neon execution schema, preserving the current migration lineage through 0034. The provider operation journal is the only durable submission/idempotency record; provider calls remain disabled until the separate staging acceptance gates are approved.

## Migration rebasing

Historical migrations 0021–0030 are rebased as current migrations 0035–0044. No existing migration is edited or renumbered.

| New migration | Capability |
| --- | --- |
| 0035 | Deferred video submission polling and completion recovery |
| 0036 | ElevenLabs dubbing task inbox, completion leases and retry state |
| 0037 | Canonical workflow asset/upload-intent contract extended for FLAC |
| 0038 | Dubbing settlement evidence and completion fencing |
| 0039 | HeyGen video translation tasks, webhook and completion lifecycle |
| 0040 | Durable provider-operation journal with idempotent admission |
| 0041 | Dubbing financial evidence through worker-only RPCs |
| 0042 | Immutable, source-fingerprinted rate-card snapshot per operation |
| 0043 | Explicit reconciliation-required transition for ambiguous submissions |
| 0044 | Runtime default-deny and least-privilege grants |

## Runtime capabilities added

- Provider-operation repository binds a provider request to immutable run, job, owner, project, node, idempotency key, request hash, approved maximum and exact rate-card snapshot.
- ElevenLabs speech, sound-effect and dubbing adapters preserve verified usage dimensions and provider receipts.
- Dubbing task and webhook repositories use durable inbox records, claim tokens, lease renewal, output checkpoints and settlement evidence.
- HeyGen translation lifecycle and worker support durable task polling, completion leases and bounded retry/reconciliation.
- Google Veo adapter uses workload identity and a private reference-image resolver; no static cloud key is introduced.
- Image and video workflow adapters resolve deterministic requests from the immutable workflow graph and quote against administrator-attested provider rate cards.
- Private asset upload HTTP contracts reuse the existing canonical workflow asset registry and upload-intent RPCs; the capability manifest exposes readiness without enabling provider execution.

## Verification

The Neon PostgreSQL CI workflow now:
1. Applies every migration in numeric order through 0044 to disposable PostgreSQL 17 and 18 databases.
2. Verifies dubbing lifecycle, provider-operation journal, immutable pricing snapshot, worker-only RPC privileges, and workflow RLS/default-deny contracts.
3. Runs 29 targeted repository, lifecycle, adapter, safety and UI-contract tests.

## Safety and release gates

- All provider and worker submission flags remain default-off.
- No live provider generation, provider credentials, hosted Neon migration, Render environment change, production deployment or paid infrastructure change is part of this PR.
- No additional Render worker/service is introduced.
- Provider activation still requires the approved canonical staging migration, private storage round-trip, provider cost/credit settlement, workload identity, consent and recovery acceptance.
- This is not a claim that the full workflow executor cutover or all provider journeys are complete.
