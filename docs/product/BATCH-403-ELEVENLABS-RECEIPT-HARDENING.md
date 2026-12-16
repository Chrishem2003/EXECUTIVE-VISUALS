# Batch 403 — ElevenLabs receipt and billing-boundary hardening

## Implemented
- Bound both initial dubbing-project receipts and additional-language receipts to 1 MiB while streaming response bodies.
- Parse only validated JSON objects; malformed or oversized chunked responses fail closed.
- Preserve the existing owner/project quote, authorization, pre-submission journal, provider receipt, private asset publication, authoritative actual-cost evidence and idempotent settlement path.
- Add tests for chunked success responses, oversized receipts and malformed JSON.

## Safety
- No provider calls are made during construction or tests against real services.
- No credentials or customer data added.
- No provider spending, migration, production deployment or merge.
- Existing `ELEVENLABS_ENABLED` and `ELEVENLABS_ALLOW_REMOTE` gates remain default-off.

## Release gate
The durable Neon dubbing task journal and lease-fenced completion lifecycle remain the required execution path. The new body-size boundary hardens provider responses but does not enable remote generation or relax any financial approval.
