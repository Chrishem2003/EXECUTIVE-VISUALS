# Batch 289 — recover expired ElevenLabs dubbing output URLs

## Change

ElevenLabs dubbing completion already fetches the current language receipt before downloading outputs, but a signed Google Storage URL can expire between receipt retrieval and download. The gateway now classifies HTTP 401/403/404 from signed output retrieval as `ELEVENLABS_OUTPUT_URL_EXPIRED` without exposing the signed URL.

The lifecycle responds to that specific error by fetching one fresh language receipt and retrying once only when the project language is still completed and both revision counters exactly match the originally approved output revision. It never retries generic network, server, validation or audio parsing failures. If the provider revision changes, the lifecycle fails closed for reconciliation without downloading or publishing the new output.

Audio and subtitle downloads share the same bounded recovery path and remain inside the existing completion lease and cancellation checks.

## Regression coverage

- Gateway classifies expired signed output responses distinctly.
- Audio output refreshes once and succeeds when the completed revision is unchanged.
- A changed output revision blocks the refreshed download, publication and settlement.
- Existing private ingestion, lease fencing, and financial settlement tests remain intact.

## Safety

Feature-branch source, tests and documentation only. No provider calls, storage/database writes, migrations, credentials, billing changes, paid infrastructure, deployments or production changes.