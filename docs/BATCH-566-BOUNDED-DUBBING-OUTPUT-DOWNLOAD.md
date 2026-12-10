# Batch 566 — bounded private dubbing-output downloads

## Change

The ElevenLabs dubbing completion path now consumes the provider's private output response as a bounded stream rather than buffering an arbitrary response with `arrayBuffer()` before enforcing the 512 MiB output limit.

- Reject a declared `Content-Length` above the configured 512 MiB ceiling before reading response bytes.
- Read streaming response chunks incrementally and stop/cancel the reader as soon as the cumulative byte count exceeds the ceiling.
- Release the stream reader lock after success or failure.
- Preserve the existing empty-output rejection and private-ingestion-only handoff. The provider URL is never returned to the customer.
- Require a readable response stream; reject responses without one rather than falling back to an unbounded `arrayBuffer()` allocation.

## Verification added

- A declared oversized output is rejected before `arrayBuffer()`, private ingestion or financial settlement.
- A streamed response that crosses the cumulative byte ceiling is cancelled immediately, releases its reader lock, and cannot be ingested or settled.
- A small streamed response is assembled and passed to the existing private ingestor; the test fails if the buffering fallback is used.
- Existing Batch 178 completion fixtures now include matching current/output revision values, preserving their intended successful-completion scenario under the new stale-output guard.

## Safety

This is source, regression-test and documentation work only. No ElevenLabs request, provider spend, storage write, database migration, hosted staging mutation, deployment, production change or merge is performed. Existing reservation and reconciliation behavior remains authoritative when output download fails.
