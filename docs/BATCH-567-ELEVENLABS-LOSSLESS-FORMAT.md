# Batch 567 — verify ElevenLabs lossless dubbing media format

## Finding

The current ElevenLabs language-target example returns `outputs.lossless_audio` as an `.flac` object, while the application previously labeled the downloaded bytes `audio/wav`. That mismatch could mislead downstream media probing and editing.

## Change

- Verify the downloaded lossless output begins with the FLAC `fLaC` stream marker.
- Set the private-ingestion MIME type to `audio/flac` only after the bytes pass signature validation.
- Reject unsupported or mislabeled payloads before private asset ingestion and before actual-cost settlement.
- Require a readable response stream; there is no unbounded `arrayBuffer()` fallback when a runtime omits streaming.
- Preserve the bounded streaming download and existing reconciliation behavior.
- Update existing completion fixtures to use valid FLAC bytes and assert the exact MIME type.

## Verification added

- Valid FLAC output reaches private ingestion with `audio/flac`.
- A non-FLAC payload is quarantined for reconciliation and cannot be ingested or settled.
- The streaming regression continues to prove no unbounded `arrayBuffer()` allocation is used.

## Safety

Source, tests and documentation only. No provider calls, spend, private storage writes, hosted migrations, live staging mutations, deployments, production changes, merge or deletion.
