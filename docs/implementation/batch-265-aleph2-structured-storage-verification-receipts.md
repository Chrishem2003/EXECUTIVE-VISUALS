# Batch 265 — bind Aleph 2.0 publication to structured Neon verification receipts

## Finding

The canonical `createNeonObjectStorage().verifyObject()` contract returns a structured receipt containing the bucket, path, byte size, SHA-256 and content type after it has streamed and verified the object bytes. Aleph 2.0 publication treated that return value as the boolean `true`. The two real interfaces therefore disagreed, causing a verified output to be rejected before workflow asset registration.

## Changes

- Consume the structured verification receipt returned by canonical Neon object storage.
- Require exact equality for configured storage bucket, canonical workflow object path, byte size, SHA-256 and media type.
- Fail closed on boolean-only, missing, malformed or mismatched receipts.
- Add regression coverage for bucket, path, size, checksum and media-type mismatches, including a legacy boolean `true` result.
- Keep workflow asset registration after successful exact receipt validation only.

## Safety

Source and test changes only. No provider calls, paid generations, live storage writes, staging database writes, migrations, credential changes, deployments, restarts, production changes, merges or deletions.
