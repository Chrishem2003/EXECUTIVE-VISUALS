# Google Gemini Omni 1.2 Flash — Vertex durable video integration
Date: 2026-12-16
Status: staging implementation; provider execution remains gated and disabled

## Scope
The existing Vertex client and private GCS output ingestor are now paired with a durable cloud-video adapter for `gemini-omni-1.2-flash`. The adapter:
- requires an authenticated leased `video.generate` job and matching request hash;
- requires a prepared plan explicitly marked as approved;
- requires the durable owner/project budget-approval validator before submission;
- persists the Vertex interaction ID and GCS output URI before returning a task receipt;
- polls only an interaction owned by the exact user, project and job;
- carries the current worker lease into private GCS output ingestion;
- accepts only a single private MP4 output under the exact job/request prefix;
- captures token usage and reconciles input, text/reasoning and video-output charges from provider usage evidence;
- supports owner-scoped cancellation and interaction retention.

The interaction repository now supports an explicit model allowlist. Its default remains Gemini Omni 1.1 only; callers must explicitly allow Gemini Omni 1.2. Output URI validation is model-specific: legacy Files API URIs cannot be accepted for Vertex 1.2 rows, and GCS output URIs must match the dedicated job/request path.

## Current published pricing
Google Cloud Model Garden currently lists Gemini Omni 1.2 Flash at:
- Input (text/image/video/audio): $1.50 per million tokens.
- Text output (response and reasoning): $9.00 per million tokens.
- Video output: $12.00 per million tokens.

Official pricing: https://cloud.google.com/model-garden/pricing
Model capabilities and limits: https://docs.cloud.google.com/gemini/platform/models/gemini/omni-1-2-flash

The estimator reserves the documented maximum 131,072 input tokens plus 260,640 output tokens. At the published rates, the conservative maximum reservation is $3.324288. This is a non-billable ceiling estimate, not the customer charge. Settlement requires authoritative interaction usage with modality breakdown and reconciles exact input, text/reasoning and video tokens. Unknown or inconsistent modalities fail closed.

For 720p output, Google documents 5,792 output tokens per second. A 15-second output therefore uses 86,880 video-output tokens before input and text/reasoning usage. The actual charge depends on the complete provider usage record, not duration alone.

## Release controls
- The provider adapter is not enabled by this code change.
- No Vertex request or billable generation was made.
- Google Cloud credentials, workload identity, GCS bucket IAM and service configuration remain operator-managed.
- The migration extending the interaction model constraint is source-controlled only; it has not been applied to staging or production.
- The dedicated GCS bucket must be private and IAM-scoped; output objects must be validated and ingested before publication.
- Production rollout requires explicit staging approval, real redacted response fixtures, end-to-end PostgreSQL tests, billing reconciliation and a separate provider execution approval.

## Verification
Run `npm run verify:google-omni-vertex` for Vertex transport, output ingestion, adapter, pricing and model-scoped interaction repository tests.
Run `npm run verify:series` for strict storyboard output provenance and handoff tests.
