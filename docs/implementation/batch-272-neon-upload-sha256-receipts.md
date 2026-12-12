# Batch 272 — bind Neon upload receipts to SHA-256

## Finding

The Neon object-storage `upload` operation already computed the SHA-256 digest for SigV4 payload signing, but its structured upload receipt omitted that digest. Aleph 2.0 therefore validated bucket, path, size and media type before readback, while the digest was only bound during the later readback verification.

## Changes

- Return the already-computed payload SHA-256 in Neon in-memory upload receipts.
- Require the upload receipt digest to match the exact provider output digest.
- Keep the subsequent independent storage readback verification and digest comparison.
- Add storage adapter and Aleph 2.0 regression coverage for missing and mismatched upload digests.

## Safety

Source, deterministic tests and documentation only. No provider calls, paid generations, object writes, database writes, migrations, credential changes, deployments, merges or production changes.
