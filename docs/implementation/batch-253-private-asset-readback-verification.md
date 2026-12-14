# Batch 253 — independently verify private object bytes before Asset Library publication

## Delivered

- Adds bounded read-back verification to the Supabase private-storage adapter using a short-lived signed URL, exact content type, expected byte count and streamed SHA-256.
- Adds the same independent read-back verification to Cloudflare R2.
- Reuses the existing verification implementations in Backblaze B2 and Neon object storage.
- Makes independent object verification a required cloud asset repository capability.
- Verifies buffered uploads and streamed uploads before inserting Asset Library metadata.
- Verifies idempotent worker publication objects before the atomic finalization RPC, including replay of an existing publication candidate.
- Preserves lease checks, private bucket/path binding, compensating cleanup and durable cleanup-outbox behavior when read-back verification fails.
- Adds regression tests for correct read-back, checksum/size/content-type mismatch, and refusal to publish metadata when storage verification fails.

## Acceptance boundary

This is source and automated-test implementation only. It does not configure or enable cloud storage, create or mutate buckets, perform a staging write/read-back, apply migrations, change Render, or touch production. The separately approved manual storage acceptance workflow remains the only path for live staging object-write verification.

## Verification

Focused Supabase, R2 and cloud asset repository tests are part of the server verification suite. Exact-head CI is required before acceptance.
