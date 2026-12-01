# Replicate adapter — Batch 180

## Delivered in this branch

- Server-side Replicate HTTP adapter with pinned 64-character model-version allowlists.
- Per-model server-owned input validation; browser input cannot select an arbitrary model or version.
- Asynchronous prediction create, status retrieval and cancellation.
- Bounded request deadlines and prediction Cancel-After configuration.
- Signed webhook verification using Replicate's webhook-id, webhook-timestamp and webhook-signature headers, HMAC-SHA256, constant-time comparison and a bounded replay window.
- No automatic retry after an ambiguous prediction submission. A timeout or uncertain 5xx/429 submission is surfaced as REPLICATE_SUBMISSION_AMBIGUOUS for durable reconciliation.
- Deterministic tests use mocked HTTP; CI never contacts Replicate or incurs provider charges.

## Deliberately not enabled

This adapter is an isolated provider integration primitive. It is not yet registered as an executable production capability and is not wired into the durable cloud worker composition, quote/reservation/settlement pipeline, private output ingestion or provider-cost evidence resolver.

Do not expose Replicate in the customer model picker, do not set a production enable flag, and do not submit live predictions until those integration gates and staging acceptance are complete. The adapter returns provider output metadata only; callers must ingest generated files into private storage and must never publish Replicate's temporary delivery URLs as customer asset URLs.

## Required follow-on integration

1. Add Replicate to the existing provider catalog as disabled/unconfigured until the server token, explicit model allowlist, model-specific rate-card evidence and remote opt-in are all present.
2. Add typed operation contracts for image, video, audio and other supported model families. Do not infer capabilities from a model name or arbitrary Replicate model metadata.
3. Bind the exact pinned model/version and normalized input hash into the existing quote and approval record.
4. Submit only from the existing durable worker after customer-credit and provider-budget reservations are confirmed.
5. Persist the prediction ID before polling; reconcile ambiguous submissions without blind resubmission.
6. Verify webhook authenticity and deduplicate delivery IDs in the durable event store; webhook payloads are hints, not authority to settle a charge.
7. Poll/verify terminal state, retrieve cost evidence, ingest output into private storage, verify checksum and media type, then settle using the existing immutable financial ledger.
8. Test duplicate/reordered webhooks, worker restart, expired leases, cancellation, provider outage, output expiry, ambiguous submit, tenant isolation and idempotent settlement in disposable PostgreSQL.

## Provider contract references

- Replicate prediction creation and async lifecycle: https://replicate.com/docs/topics/predictions/create-a-prediction/
- Replicate HTTP API: https://replicate.com/docs/reference/http/
- Replicate webhook verification: https://replicate.com/docs/topics/webhooks/verify-webhook/

## Safety

- No provider request is made by CI.
- No credentials are committed or printed.
- No migration, production deployment, live staging activation, paid resource or billing change is included.
- Existing queues, provider registry, financial ledgers and asset storage remain the only intended integration points.
