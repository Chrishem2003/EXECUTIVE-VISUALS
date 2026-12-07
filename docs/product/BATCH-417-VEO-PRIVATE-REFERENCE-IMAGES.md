# Batch 417 — private reference-image support for Google Veo 3.1

## Scope

Adds owner/project-scoped image-to-video reference inputs to the direct Vertex AI Veo adapter, Neon staging provider registry, durable workflow request contract and workflow inspector UI.

## Behavior

- Accept one to three private asset IDs through `referenceImageAssetId`, `referenceImageAssetIds` or `referenceImages`.
- Expose a multi-select of project image assets in the workflow inspector and persist the selected IDs into the immutable workflow request hash.
- Require the existing explicit rights confirmation before a workflow containing reference images can be quoted or approved.
- Expose the documented `allow_adult` / `disallow` person-generation safety choice in the inspector and include it in the immutable provider input.
- Align workflow seed validation with Google's unsigned 32-bit range.
- Resolve each asset through the injected server-side `resolveReferenceImageDataUrl({assetId, ownerId, projectId})` callback.
- The staging provider composition resolves the asset through private Neon asset metadata, checks exact owner/project scope, requests a short-lived signed read, restricts the URL to the configured Neon storage host, then verifies byte count, media signature and SHA-256 before returning data.
- Require a workflow job with both owner and project identity before resolving media.
- Accept only bounded PNG or JPEG base64 data URLs returned by the private resolver.
- Convert resolved data into Google's `instances[].referenceImages[]` contract with `image.bytesBase64Encoded`, `image.mimeType` and `referenceType: "asset"`.
- Reject arbitrary URLs, raw client data URLs, duplicate IDs, more than three references, unsupported MIME types and missing resolvers.
- Keep base64 media transient in the prepared in-memory submission object; provider input retains asset IDs, not resolved media bytes.
- Preserve existing private GCS output-prefix validation, model-scoped operation polling, signed-host allowlisting, quote controls and person-generation safety settings.

## Verification

Regression tests cover direct adapter resolution, owner/project scope propagation, the maximum reference count, unsupported MIME types, arbitrary URL rejection, resolver absence, Neon composition wiring, signed-host checks, checksum/media integrity, workflow rights gates, request-hash binding and inspector controls.

## Provider reference

Google Cloud Veo 3.1 reference-image documentation specifies up to three subject images and PNG/JPEG image payloads:
https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/video/generate-videos-from-references?hl=en

## Safety and operations

No live Veo generation, provider spend, IAM/bucket policy changes, production database migration, production deployment or paid infrastructure is performed.
