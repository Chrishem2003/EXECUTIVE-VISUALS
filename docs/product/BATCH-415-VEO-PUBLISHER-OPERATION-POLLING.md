# Batch 415 — align Veo operation identity and polling with Google's REST contract

## Finding

The Batch 414 validator assumed a generic Vertex long-running operation resource and polled it with `GET /v1/{operationName}`. Google's Veo REST documentation specifies a model-scoped publisher operation and a dedicated polling method.

## Correct provider contract

- Submission: `POST /v1/projects/{project}/locations/{location}/publishers/google/models/{model}:predictLongRunning`.
- Returned operation: `projects/{project}/locations/{location}/publishers/google/models/{model}/operations/{operationId}`.
- Polling: `POST /v1/projects/{project}/locations/{location}/publishers/google/models/{model}:fetchPredictOperation`.
- Poll body: `{"operationName":"{full returned operation resource name}"}`.

## Implementation

- Validate the full returned operation resource against the configured project, region, Google publisher, exact configured Veo model and operation-ID segment.
- Reject a valid operation for another model as well as cross-project, cross-region and malformed names.
- Poll only through the documented model-scoped `fetchPredictOperation` method using POST and the exact operation name.
- Keep the Batch 414 private GCS output-prefix validation and signed HTTPS host allowlist intact.
- Update provider fixtures and add explicit assertions for polling method, URL and request body.

## Verification

CI must pass on the exact Batch 415 head before the stacked PR is considered ready. No live Veo generation, IAM changes, production migration/deployment, provider spend or paid infrastructure is performed.

## Primary provider source

Google Cloud, *Generate videos from references*, REST section, last updated 2026-12-01:
https://docs.cloud.google.cn/gemini-enterprise-agent-platform/models/video/generate-videos-from-references?hl=en
