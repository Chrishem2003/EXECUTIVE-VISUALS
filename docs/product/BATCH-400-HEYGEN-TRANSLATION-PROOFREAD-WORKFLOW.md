# Batch 400 — HeyGen translation and proofread workflow foundation

## Implemented in this batch

- A separately gated HeyGen Video Translation API gateway for the v3 translation and proofread endpoints.
- Multi-language requests with one immutable idempotency key and one provider translation identifier per target language.
- Proofread session creation, status lookup, signed SRT download URL validation, private SRT download, edited-SRT URL submission and final generation from an approved proofread session.
- Source-video URLs are accepted only when HTTPS, short-lived and served from an explicitly configured private-storage host allowlist.
- HeyGen credentials are not sent to signed-output downloads; redirects are rejected and response bodies are stream-limited.
- A workflow adapter requires exact USD quote hash, owner/project authorization, a verified private asset, measured source duration, a pre-submission journal, provider receipt journal and per-language durable task journal.
- A new `video.translate` workflow node is typed, quote-described and routed only through the injected governed HeyGen adapter.
- Quote usage is measured as source-video seconds multiplied by target-language count and resolved against an exact `heygen:video-translation` rate card.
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

This batch does **not** enable production or staging translation execution. The durable per-language completion table, lease-fenced polling/settlement worker, private video/caption ingestion and runtime registration remain required before `video.translate` can be advertised as ready. The Neon staging runtime explicitly rejects a translation adapter without its completion lifecycle, so queued provider tasks cannot be stranded behind a falsely green capability flag.

No HeyGen API calls, credentials, paid generation, migrations, storage writes, production deployments or merges were performed. The SQL migration is not applied by this PR.

## Verification

Regression tests cover multi-language provider payloads, proofread session creation and SRT review, idempotency headers, source/output host allowlists, bounded downloads, quote-hash binding, durable per-language task journaling and fail-closed workflow capability gating.
