# Batch 569 — bounded ElevenLabs generation audio responses

## Scope

Batch 567 secured completed dubbing downloads. This batch closes the parallel response-buffering path used by text-to-speech and sound-effect generation.

## Changes

- Route both `bytes` and `bytesWithHeaders` provider responses through the same bounded readable-stream consumer used by dubbing.
- Enforce a 512 MiB maximum response size before and during consumption.
- Reject response shims/runtimes without readable streams instead of calling unbounded `arrayBuffer()`.
- Add a provider-accepted lifecycle callback after a successful HTTP response and before consuming audio bytes.
- If audio download/validation fails after provider acceptance, retain the reservation for reconciliation rather than releasing a potentially billable provider operation.

## Regression coverage

- Declared oversized speech output is rejected before buffering, ingestion or settlement.
- A successful provider response followed by output-download failure retains the reservation.
- Sound-effect generation cannot use an unbounded `arrayBuffer()` fallback.
- Default generated-audio fixtures now exercise real one-chunk bounded streams.

## Safety

Source, tests and documentation only. No provider requests, spend, private storage writes, hosted migrations, staging changes, deployments, production changes, merge or deletion.
