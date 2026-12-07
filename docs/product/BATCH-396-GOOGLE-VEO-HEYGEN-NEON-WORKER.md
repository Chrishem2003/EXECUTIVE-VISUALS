# Batch 396 — Google Veo and HeyGen in the Neon video worker

## Scope

Adds two optional provider adapters to the existing durable Neon video-worker registry:

- Google Veo 3.1 direct Vertex AI long-running operations.
- HeyGen Avatar IV / v3 avatar video tasks.

Both use the existing private-output ingestor, owner-scoped Supabase asset authorization, leased worker, workflow quote and settlement boundaries. They do not introduce a second queue, storage system or billing ledger.

## Google Veo

- Uses the exact Vertex AI publisher model and configured Google Cloud project/region.
- Requires an explicit private `gs://` output prefix; provider output is accepted only from that bucket and prefix.
- Supports a short-lived Google Cloud metadata-server access token or injected workload-identity token resolver.
- Signs bounded GCS output URLs through the IAM Credentials `signBlob` API; output hosts are separately allowlisted before private ingestion.
- Stores the provider operation name as the durable task identity and polls the existing long-running operation.
- The exact provider/model rate card from the canonical Neon workflow quote service is required before submission.
- Actual usage is reconciled against the same immutable provider rate-card snapshot and workflow quote checkpoint persisted with the submission.

The metadata-server implementation is intended for a Google Cloud worker with an attached service account. A Render worker does not provide the Google metadata server; on Render, the host must inject a supported workload-identity token and GCS URL signer. No service-account key fallback is implemented.

## HeyGen

- Uses the official HeyGen v3 API and server-side API key.
- Avatar IV accepts an owned image asset ID, script, voice ID and bounded explicit duration estimate; it does not accept an arbitrary external image URL.
- A project-scoped authorizer must confirm both authorization and consent for the likeness/image and voice before the provider request.
- Provider output URLs are host-allowlisted and ingested into the existing private Neon asset bucket.
- The exact provider/model rate card from the canonical Neon workflow quote service is required before submission.
- The task's reported duration is reconciled against the persisted rate-card snapshot.

HeyGen remains unregistrable unless the dedicated worker host injects the consent authorizer. No implicit consent, avatar identity lookup, or default allow policy is created.

## Cost and replay guarantees

- Pricing records must match the exact provider, model, operation and USD unit.
- The current workflow credit conversion is fixed at 100 credits per USD.
- Approved maximum provider spend is checked before the provider POST.
- The selected rate-card version and commercial-policy snapshot are persisted with the provider submission checkpoint and passed into actual-cost reconciliation after a restart.
- Provider task identity, actual USD amount and evidence reference are returned to the existing financial settlement resolver.
- A missing task receipt, usage duration, rate-card snapshot or cost evidence blocks settlement rather than assuming a zero charge.

## Activation boundary

All provider enablement and remote-execution gates remain default-off. No Google Cloud credentials, HeyGen API key, consent data, provider pricing records, GCS bucket, hosted migration, or production environment variable is created or changed by this batch. No live provider request is performed by tests or adapter composition.
