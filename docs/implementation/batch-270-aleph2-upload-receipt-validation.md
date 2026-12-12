# Batch 270 — validate Aleph 2.0 private upload receipts

## Finding

Aleph 2.0 publication already verifies the stored object by streaming it back and comparing its bucket, canonical path, byte size, SHA-256 and media type. The canonical Neon storage upload operation also returns a structured receipt, but publication previously ignored that first receipt.

## Changes

- Require the canonical upload receipt for newly written workflow outputs.
- Bind its bucket to the configured private storage bucket.
- Bind its object path, byte size and content type to the exact approved output.
- Stop before readback verification and workflow asset registration when the upload receipt is missing or mismatched.
- Preserve the subsequent full readback verification, including SHA-256, before asset registration.
- Add regression coverage for wrong bucket, path, size, content type, boolean-only and missing upload receipts.

## Safety

Source, deterministic tests and documentation only. No provider calls, paid generations, storage writes, database writes, migrations, credential changes, deployments, restarts, merges or production changes.
