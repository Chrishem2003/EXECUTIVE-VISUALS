# Batch 400 — HeyGen translation and proofread workflow foundation

## Implemented in this batch

- A separately gated HeyGen Video Translation API gateway for the v3 translation and proofread endpoints.
- Multi-language requests with one immutable idempotency key and one provider translation identifier per target language.
- Proofread session creation, status lookup, signed SRT download URL validation, private SRT download, edited-SRT URL submission and final generation from an approved proofread session.
- Source-video URLs are accepted only when HTTPS, short-lived and served from an explicitly configured private-storage host allowlist.
- HeyGen credentials are not sent to signed-output downloads; redirects are rejected and response bodies are stream-limited.
- A workflow adapter requires exact USD quote hash, owner/project authorization, a verified private asset, measured source duration, a pre-submission journal, provider receipt journal and per-language durable task journal.
- Add Neon migration source for tenant-scoped per-language translation tasks, reservation binding, completion leases, output checkpoints and one aggregate node-level settlement receipt.
- Add a PostgreSQL repository, lease-heartbeating completion worker, private video/caption ingestion lifecycle and crash-safe reuse of already-ingested outputs.
- Per-language provider costs are recorded first; the shared reservation is settled exactly once only after every target-language output is privately ingested. The aggregate actual cost must remain within the single approved workflow reservation.
- A new `video.translate` workflow node is typed, quote-described and routed only through the injected governed HeyGen adapter.
- Quote usage is measured as source-video seconds multiplied by target-language count and resolved against an exact `heygen:video-translation` rate card. Duration can be connected from a media-probe node and is revalidated against the resolved private asset before submission.
- Neon staging runtime composition rejects partial translation adapters and keeps the node unavailable until a lease-fenced completion lifecycle is injected.

## Provider contract

The gateway follows HeyGen's documented API operations:

- `POST /v3/video-translations`
- `GET /v3/video-translations/{video_translation_id}`
- `POST /v3/video-translations/proofreads`
- `GET /v3/video-translations/proofreads/{proofread_id}`
- `GET /v3/video-translations/proofreads/{proofread_id}/srt`
- `PUT /v3/video-translations/proofreads/{proofread_id}/srt`
- `POST /v3/video-translations/proofreads/{proofread_id}/generate`

The provider returns asynchronous per-language tasks. Proofread is an explicit pre-render review path; the final render is not started by creating a proofread session.

## Deliberate release gate

The complete code path is now present, but staging execution remains **disabled by default**. It can only be enabled through the Neon runtime adapter factory with the full submission and lease-fenced completion lifecycle, a separately approved private-asset resolver/ingestor, an authoritative actual-cost resolver, a settlement callback, a verified HeyGen translation rate card, and the independent `HEYGEN_TRANSLATION_ENABLED`, `HEYGEN_TRANSLATION_ALLOW_REMOTE` and `HEYGEN_TRANSLATION_WORKER_ENABLED` gates. The new migration must first be reviewed and applied to the isolated staging database; it is not applied by this PR. Production remains untouched.

No HeyGen API calls, credentials, paid generation, migrations, storage writes, production deployments or merges were performed. The SQL migration is not applied by this PR.

## Verification

Regression tests cover multi-language provider payloads, proofread session creation and SRT review, idempotency headers, source/output host allowlists, bounded downloads, quote-hash binding, durable per-language task journaling and fail-closed workflow capability gating.
