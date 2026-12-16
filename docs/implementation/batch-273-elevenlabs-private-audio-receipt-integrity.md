# Batch 273 — verify ElevenLabs private audio publication receipts

## Finding

The governed ElevenLabs runtime published generated speech and sound-effect bytes by calling the private storage upload operation and then registering the asset. It did not validate the structured upload receipt or independently read the object back before the asset became visible in the project library.

## Changes

- Add the already-computed SHA-256 digest to Neon in-memory upload receipts.
- Require the upload receipt to match the configured private bucket, canonical object path, exact byte size, SHA-256 and media type.
- Independently verify the stored object using the same expected size, digest and media type.
- Require the readback receipt to match the configured bucket and exact object identity before workflow asset registration.
- Clean up the object path on upload-receipt, readback or registration failure.
- Add regression coverage for mismatched/missing bucket, path, size, digest and media type, including boolean-only and null receipts.

## Safety

Deterministic source, test and documentation changes only. No ElevenLabs requests, paid audio generation, storage writes, database writes, migrations, credential changes, deployments, merges or production changes.
