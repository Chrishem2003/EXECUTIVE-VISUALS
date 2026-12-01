# Batch 188 — Verified, idempotent private audio ingestion

## Research findings

- ElevenLabs Dubbing v2 returns a single lossless audio output. Its current language-target examples use either WAV or FLAC output.
- The signed output URL expires after approximately one hour. It is a transfer credential, not a durable media reference.
- A completed language can retain an older output while its transcript revision is stale. Completion must compare `revision` with `output_revision` before accepting the output.
- ElevenLabs' project creation prepays one language. Additional language targets have separate charges, so billing governance must follow project/language reservations rather than assume a post-download charge.

## Delivered

### 1. FFprobe-backed audio validation

Added `server/private-audio-output-ingestion.mjs` with:
- Container and codec verification from the actual downloaded bytes.
- Exactly one audio stream and no video stream.
- Bounded duration (0.1 seconds to 3 hours), sample rate (8–192 kHz), and channel count (1–8).
- Supported WAV, FLAC, MP3, M4A, AAC and OGG media types with matching filename extensions.
- Bounded file size and timeouts.
- Temporary media files are removed on both success and failure.

Client filename and MIME metadata are not treated as proof of media format.

### 2. Deterministic private asset identity

Added `createIdempotent` to the cloud asset repository:
- Asset IDs are deterministic for the owner, project and idempotency key.
- Replays return the existing asset only when owner, project, media type, filename, checksum and complete metadata match.
- Reusing an idempotency key with different bytes or provenance is rejected.
- The metadata insert retry path checks for an already-persisted identical asset before scheduling object cleanup.
- Existing random-ID asset creation remains unchanged for callers that do not request idempotency.

The deterministic identity closes the upload-success/metadata-checkpoint crash window when the worker retries the same leased task.

### 3. ElevenLabs completion correctness

- Preserves the provider's actual WAV or FLAC extension and MIME type.
- Rejects unsupported output formats before downloading.
- Refuses to ingest a stale output when `output_revision` differs from `revision`.
- Refuses to publish output until the parent project is `ready`.
- Passes owner/project scope, a stable filename, provider references and the deterministic idempotency key into private ingestion.

### 4. Private storage compatibility

The cloud asset registry, Supabase storage boundary and Neon object storage boundary now accept AAC and FLAC in addition to the previously supported audio formats.

## Verification

```sh
node --test server/tests/cloud-assets-idempotency.test.mjs
node --test server/tests/private-audio-output-ingestion.test.mjs
node --test server/tests/elevenlabs-audio-adapter.test.mjs
npm run verify:neon-storage
npm run verify:neon-dubbing-worker
npm run typecheck
npm run build
```

Tests cover real media-probe contracts, rejected video/mismatched formats, temporary-file cleanup, deterministic asset replay, cross-tenant identity separation, changed-byte conflicts, WAV/FLAC handling and stale provider revisions.

## Rollout and safety boundary

- No ElevenLabs provider call or paid generation is made by the tests.
- No new secret or rate card is created.
- No Neon or Supabase migration is applied.
- No storage bucket, Render service, staging environment or production deployment is changed.
- The webhook worker remains opt-in and requires its separately governed adapter composition.
- This batch supplies the verified audio-ingestion boundary; it does not claim that the missing default financial/governance composition is now active.
