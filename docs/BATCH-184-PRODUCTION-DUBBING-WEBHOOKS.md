# Batch 184 — Production dubbing webhook delivery

## Scope

Batch 184 adds a signed, idempotent webhook intake path for the Batch 183 ElevenLabs Dubbing v2 project lifecycle.

- Public API endpoint: \`POST /api/webhooks/elevenlabs/dubbing\`.
- Exact raw-body HMAC-SHA256 signature verification using the \`ElevenLabs-Signature\` header.
- Timestamp tolerance of 30 minutes, constant-time digest comparison and a 256 KiB request limit.
- Supports \`dubbing_project_ready\`, \`dubbing_project_failed\`, \`dubbing_language_completed\` and \`dubbing_language_failed\`.
- Durable Neon inbox with event-hash deduplication, lease-fenced claims, heartbeat lease renewal during long audio downloads, retry scheduling and reconciliation quarantine.
- A trigger-maintained provider-project/language-to-tenant mapping; webhook senders cannot choose an owner or project.
- Provider-signed output URLs are deliberately discarded. The worker calls the authenticated Dubbing API again and obtains a fresh URL before private ingestion.
- Dubbing project creation can attach up to three explicitly configured workspace webhook IDs.
- A governed worker processes completed/failed language events through the existing private ingestion and actual-cost settlement path.
- Confirmed failed language targets release the matching customer reservation; project-level failures are quarantined for multi-target reconciliation rather than guessing which reservations to release.

## Official API research

- Dubbing project webhook subscription and event names: https://elevenlabs.io/docs/api-reference/dubbing/create-project
- Webhook signature contract and SDK verifier: https://elevenlabs.io/docs/eleven-api/resources/webhooks
- Official Python SDK HMAC implementation: https://github.com/elevenlabs/elevenlabs-python/blob/main/src/elevenlabs/webhooks_custom.py
- Language-target terminal state and expiring output URL: https://elevenlabs.io/docs/api-reference/dubbing/language-targets/get-language-target
- Dubbing production-master limitation: https://elevenlabs.io/docs/overview/capabilities/dubbing

## Configuration

The API route is disabled unless \`ELEVENLABS_DUBBING_WEBHOOK_ENABLED=true\`.

Required API environment:

- \`ELEVENLABS_DUBBING_WEBHOOK_ENABLED=true\`
- \`ELEVENLABS_DUBBING_WEBHOOK_SECRET\`: the HMAC secret returned when creating the ElevenLabs workspace webhook; store it as a server-side secret.
- \`NEON_DATABASE_URL\`: the existing pooled Neon API-role connection string with TLS, on the approved staging branch.

Optional project subscription configuration:

- \`ELEVENLABS_DUBBING_WEBHOOK_IDS\`: comma-separated workspace webhook IDs, maximum three. These are identifiers, not secrets.

Register the public HTTPS callback as \`https://<your-api-host>/api/webhooks/elevenlabs/dubbing\`. Configure HMAC authentication in the ElevenLabs workspace webhook. The webhook IDs must be attached to each Dubbing v2 project creation request; this batch adds the server-side configuration hook.

## Durable processing

Migration \`0017_batch_184_elevenlabs_dubbing_webhook_inbox.sql\` adds the mapping trigger and private inbox. Apply it only to the isolated staging database after reviewing the migration and explicitly approving the operation. No migration was applied by this change.

The API returns HTTP 200 only after Neon confirms the event is durably inserted. Duplicate deliveries return 202 with \`replayed=true\`. If signature validation or durable insertion fails, the endpoint returns a non-2xx response so the provider can retry.

The worker module is \`server/elevenlabs-dubbing-webhook-worker.mjs\`; it can be hosted by the existing dedicated worker process once the complete ElevenLabs financial/private-audio adapter composition is supplied. It is not started by the API and no Render worker or provider execution gate was enabled in this batch.

## Financial and tenant safeguards

- A webhook cannot nominate an owner or project. The database resolves both from a trigger-maintained mapping of provider IDs created only by a durable owner-scoped audio submission.
- Mapping ownership is immutable for a provider project/language pair.
- The inbox stores only event type, terminal status and a bounded provider error code; it never stores signed download URLs.
- Completion is re-fetched from ElevenLabs and checked against the existing owner-scoped task before download, private ingestion and settlement.
- Failed language events release only the matching reservation after the provider confirms the failed terminal state.
- Project-level failure events are marked \`reconciliation_required\`; the worker does not guess at multi-language reservation refunds.
- Lease claims are fenced by random claim tokens. Expired claims can be reclaimed; duplicate event deliveries are idempotent.
- No API key, webhook secret, rate card or customer financial data is committed to source control.

## Remaining activation gates

1. Review and approve migration 0017 for the isolated staging branch.
2. Create the ElevenLabs workspace webhook and store its secret and ID in the staging service environment.
3. Complete the production-shaped adapter composition for durable audio storage, voice consent, exact operation rate cards, customer/provider reservations and actual-cost settlement.
4. Supply that adapter to the dedicated worker and enable its separate worker gate only after readiness passes.
5. Run signed end-to-end tests against a controlled, low-cost staging asset and verify tenant isolation, duplicate delivery, expired URL refresh, failed-job refunds and private output publication.
6. Add the final dubbed audio to the original video timeline and validate picture stream preservation, audio sync, loudness and export integrity.

No provider calls, migrations, production deployments, paid resources or new secrets were enabled by Batch 184.
