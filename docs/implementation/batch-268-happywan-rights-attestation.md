# Batch 268 — bind HappyWan media-rights attestation to the approved request

## Finding

HappyWan's cloud contract required an explicit rights confirmation whenever source or reference media was selected. However, the normalized request discarded that confirmation before computing the immutable request hash. The approval and execution record therefore did not cryptographically bind the rights attestation to the exact request.

The contract also accepted a source-video mode setting without a source video, leaving an invalid configuration to fail later in the workflow.

## Changes

- Persist `rightsConfirmed` in the immutable HappyWan request input before hashing.
- Ensure changing the attestation changes the request hash.
- Reject edit or extend mode selection unless a source video is connected; preserve the UI's default reference-mode value for generation without a source.
- Preserve the existing server-side requirement for explicit rights confirmation whenever media is selected.
- Add regression coverage for attestation persistence, hash binding, invalid mode-only requests and missing confirmation.

## Safety

Contract and deterministic test changes only. No provider requests, paid generations, credit reservations, storage writes, database writes, migrations, credentials, deployments, merges or production changes.
