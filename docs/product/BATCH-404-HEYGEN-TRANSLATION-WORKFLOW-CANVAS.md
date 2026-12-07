# Batch 404 — Customer-facing HeyGen video translation workflow

## Delivered

- Adds a typed `video.translate` node to the capability-aware Workflow Canvas palette.
- Requires a private source-video input and a human-approval input; outputs are typed as video, subtitle and asset collections.
- Adds project-video selection, measured source-duration entry, 1–12 target BCP-47 language codes, source-language, speed/precision mode, title, glossary and translation options.
- Validates the UI configuration before persistence and retains the server's authoritative tenant, source-duration, quote, reservation, approval, idempotency, private-ingestion and settlement checks.
- Keeps node creation capability-gated. The canvas does not enable provider execution or bypass readiness.

## Execution boundary

Saving the workflow node does not contact HeyGen. The durable workflow runtime must still report the translation capability ready, build the exact immutable rate-card quote, require approval and financial reservation, then journal each language task. Provider output is not exposed until private ingestion and evidence-backed settlement complete.

## Verification

- Static UI contract tests cover node ports, capability gating, project asset selection, language limits and provider identity.
- Exact-head GitHub Actions and the stacked Batch 400–403 integration checks remain required.
- No provider requests, paid usage, live migrations, hosted storage changes, production deployment or production data changes are part of this batch.

- Run history exposes each completed localized video and its caption file as separate authenticated asset links, labelled by target language; pending language tasks remain visible through the durable run status.
