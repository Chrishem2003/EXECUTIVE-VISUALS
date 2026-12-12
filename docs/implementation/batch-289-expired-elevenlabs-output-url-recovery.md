# Batch 289 — recover expired ElevenLabs dubbing output URLs

ElevenLabs dubbing completion fetches the current language receipt before downloading outputs, but a signed Google Storage URL can expire between receipt retrieval and download.

The gateway classifies HTTP 401/403/404 from signed output retrieval as `ELEVENLABS_OUTPUT_URL_EXPIRED` without exposing the signed URL. The lifecycle fetches one fresh language receipt and retries once only when the project language remains completed and both revision counters exactly match the original output revision.

Audio and subtitle downloads use the same bounded recovery path inside the existing completion lease and cancellation checks. Generic network, server, validation and media parsing failures are not retried. A changed output revision fails closed for reconciliation without downloading, publishing or settling the changed output.

Regression coverage includes audio and subtitle recovery, changed revision rejection, and the one-refresh retry limit.

Feature-branch source, tests and documentation only. No provider calls, storage/database writes, migrations, credentials, billing changes, paid infrastructure, deployments or production changes.