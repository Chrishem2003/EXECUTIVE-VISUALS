# C2PA provenance acceptance and trust policy

## Security invariant

The C2PA SDK's overall validation state and its individual validation results must agree. An explicit failed validation item always makes the asset invalid, even if the SDK's summary state is `Valid` or `Trusted`. A summary label must never mask a signature, data-hash, assertion or other validation failure.

## Trust states

- `trusted`: SDK reports Trusted and no validation item explicitly failed.
- `valid_untrusted`: SDK reports Valid and no validation item explicitly failed. Cryptographic validity is not equivalent to a trusted signer.
- `invalid`: SDK reports Invalid or any validation item explicitly failed.
- `validation_unavailable`: the SDK cannot provide a trustworthy validation result.
- `not_present`: no embedded manifest is available.

A manifest that is absent, invalid, untrusted, unsupported or unavailable must not be represented as a trusted provenance credential. The verifier does not fetch remote manifests and rechecks the media bytes before and after SDK inspection.

## Verification

Run `npm run verify:c2pa-provenance`. Regression coverage includes conflicting SDK summary and item-level failure states for both Valid and Trusted, asset hash mismatch, mutation during read, missing manifests, unsupported media types, trust-anchor loading and bounded AI-disclosure extraction.

This is a verifier hardening change only. It does not create signing keys, sign media, change certificates or trust anchors, publish exports, or enable production provenance claims.
