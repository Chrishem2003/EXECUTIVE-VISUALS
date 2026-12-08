# Batch 456 — governed FFmpeg media processing receipts

## Objective

Close the customer-visible evidence loop for durable Neon FFmpeg media operations. Customers should be able to distinguish a verified private output and settled compute receipt from an incomplete result.

## Implemented

- Extends the workflow run-node output type with the media adapter's operation, source/output asset identity, MIME type, byte size, SHA-256 and settlement reference fields.
- Adds a media processing receipt to workflow run history for FFmpeg operations in the `media.*` family.
- Displays source and output asset IDs, operation, output media type, byte size, measured USD compute amount and settlement evidence.
- Displays the full SHA-256 only inside a disclosure control and only when the value matches a 64-character hexadecimal digest.
- Labels a receipt verified only when the output is settled and the output asset identity, checksum, size, evidence ID and evidence reference are all present.
- Shows incomplete evidence as incomplete; it does not infer settlement or fabricate an asset checksum.
- Escapes all server-provided strings and uses bounded, responsive layout.
- Explicitly limits the receipt to worker-reported processing and settlement; it is not a perceptual quality or editorial approval certificate.

## Integrity boundary

The UI is read-only. The media adapter remains responsible for private owner/project authorization, worker lease checks, private output publication and durable measured-compute settlement. The inspector does not create jobs, call FFmpeg, mutate credits or authorize timeline insertion.

## Verification

Extends `neon-workflow-quality-ui-contract.test.mjs` with report shape, verified/incomplete status, evidence and styling assertions. The existing test is already included in Neon workflow execution and node-parity CI suites.

## Safety

No provider calls, media jobs, uploads, database writes, migrations, billing mutations, staging restarts, production deployments or infrastructure changes.
