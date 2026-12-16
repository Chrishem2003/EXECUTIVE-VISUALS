# Batch 402 — Google Veo workload identity composition

## Implemented
- Add a Neon workflow adapter factory that composes the direct Vertex AI Veo 3.1 adapter with the existing Google metadata-server workload identity helper.
- Bind the exact Google Cloud project, region, model and private GCS output prefix into one composition.
- Reuse metadata-backed short-lived OAuth access tokens and IAM `signBlob` GCS URL signing.
- Keep direct Vertex AI `predictLongRunning` and operation polling; no Gemini or third-party proxy fallback.
- Require an authoritative USD rate-card/cost resolver and private output ingestor before the adapter can be composed.
- Keep provider and remote execution gates independently default-off.
- Add composition tests for the direct Vertex endpoint, bearer token, private GCS output signing, cost/ingestion dependencies and disabled-by-default behavior.

## Required staging configuration
- `GOOGLE_CLOUD_PROJECT_ID`
- `GOOGLE_CLOUD_LOCATION`
- `GOOGLE_VEO_MODEL`
- `GOOGLE_VEO_OUTPUT_GCS_URI` — a private, server-owned `gs://bucket/prefix/`
- `GOOGLE_VEO_VIDEO_ENABLED` and `GOOGLE_VEO_VIDEO_ALLOW_REMOTE` — both remain false until explicitly approved
- A workload identity service account with only the minimum Vertex AI and GCS permissions, plus IAM Credentials `signBlob` permission for signed downloads

## Safety
The factory performs no network requests during construction. Metadata-server and IAM calls occur only when an explicitly enabled worker submits or polls a task. No service account key is accepted or stored; no bucket ACL, IAM policy, database or production resource is changed by this batch.

## Integration boundary
Pass `workflowGoogleVeoAdapterOptions` to `createNeonStagingRuntime` to compose the adapter into the existing workflow video registry, or pass the returned `adapter` in `workflowVideoAdapters`. The options object must include `resolveActualCost` and `ingestOutputs`; it may include a prebuilt `identity` for controlled tests. The runtime uses its canonical owner/project authorization, provider quote and settlement callbacks. The adapter does not bypass workflow approval, financial settlement, or tenant-scoped output publication.
