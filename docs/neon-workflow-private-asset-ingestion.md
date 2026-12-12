# Private Neon workflow asset ingestion

Batch 253 adds an authorized direct-to-private-storage upload path for durable Neon workflow assets. It uses the existing private `executive-visuals-media` bucket and workflow asset registry; it does not provision a new storage service.

## Upload lifecycle

1. The API calls `runtime.workflowAssetUploads.beginUpload` with the authenticated actor, project, original filename, MIME type and declared byte size.
2. Project write authorization is checked before any storage URL is issued.
3. The service writes a durable `workflow_asset_upload_intents` reservation through `reserve_workflow_asset_upload_v1`. The row binds owner, project, asset UUID, object path, media type, expected size, original name, metadata and expiry.
4. The service creates a short-lived SigV4 presigned PUT URL. Its signed headers bind the content type, owner, project, asset ID and expected size. `If-None-Match: *` is required to make the upload create-only.
5. The browser uploads directly to private object storage using every header returned by `beginUpload`.
6. The API calls `runtime.workflowAssetUploads.completeUpload` with the asset ID, original name, MIME type, byte size and SHA-256 digest.
7. The repository streams the stored object, verifies size, SHA-256, content type, signed tenant metadata and the leading file signature, then calls `complete_workflow_asset_upload_v1`.
8. The SQL function locks the intent, checks exact reservation identity and expiry, atomically registers the ready asset and marks the intent completed. Replays with the same digest are idempotent; changed content is rejected.
9. Download URL issuance checks project read authorization and retrieves the exact owner/project-scoped ready asset before returning a short-lived signed GET URL.

## Browser upload headers and CORS

Configure the private bucket CORS policy for the exact Executive Visuals web origins only. For browser uploads and downloads, allow `PUT` and `GET` (plus `HEAD` only if browser-side diagnostics require it). Allow these request headers:

- `Content-Type`
- `If-None-Match`
- `x-amz-meta-owner-id`
- `x-amz-meta-project-id`
- `x-amz-meta-asset-id`
- `x-amz-meta-expected-size`

Expose `ETag` only if the client needs it. Do not use wildcard origins with authenticated/private media.

After the actual hosted bucket has passed browser preflight and upload/download round-trip tests, set `NEON_WORKFLOW_ASSET_CORS_VERIFIED=true` in the isolated staging environment. This is an operator attestation, not an automatic claim that CORS has been configured.

## Conditional-write acceptance gate

The presigned PUT signs `If-None-Match: *` so an upload URL cannot overwrite an already-created asset object. The S3-compatible provider must enforce conditional PutObject semantics. Verify against the actual hosted Neon Object Storage bucket:

1. First PUT to a new reserved path succeeds.
2. A second PUT using the same URL and headers fails with HTTP 412 (or the provider's documented precondition failure).
3. The first object's bytes and SHA-256 remain unchanged.

Only after this hosted test passes should staging set `NEON_WORKFLOW_ASSET_CONDITIONAL_PUT_VERIFIED=true`. Until both CORS and conditional-write attestations are set, runtime readiness reports the upload service as configured but not browser-ready. The upload readiness gate does not silently bypass these checks.

Cloudflare R2 documents the conditional PutObject behavior and the required CORS headers; AWS S3 documents the SigV4 `If-None-Match` conditional write contract. Those documents are useful compatibility references, but they do not prove that the current Neon Object Storage endpoint has passed the hosted acceptance test.

## Cancellation and recovery

`abortUpload` transitions only a pending intent to cancelled and removes the current object if present. The presigned PUT capability can remain valid until its expiry, so the response deliberately reports `cleanupPending: true`. Batch 254 adds the fenced cleanup worker that waits for capability expiry and removes any object recreated after cancellation or abandoned uploads. Completed assets cannot be cancelled through this path.

Expired intents cannot be completed or published. Missing objects, mismatched metadata, wrong file signatures, cross-tenant IDs and checksum mismatches fail closed.

## Operational controls

- Upload URL TTL defaults to 300 seconds and is bounded to 30–900 seconds.
- Download URL TTL defaults to 300 seconds and is bounded to 30–3600 seconds.
- Maximum upload size is 250 MiB.
- Object paths are generated server-side and scoped as `owner/project/asset/filename`.
- Only the API login role receives execute permission on the three upload-intent RPCs. Browser roles receive no table or RPC access.
- Provider credentials and signing keys remain server-side; presigned URLs are bearer capabilities and must not be logged or shared.
- Migration `0021_workflow_asset_upload_intents.sql` is additive. It is not applied to hosted staging or production by this PR.

## Current boundary

The runtime service is composed and exposed as `workflowAssetUploads` for the authenticated API layer. Production routes, hosted bucket CORS, hosted conditional-write behavior, cleanup worker, live tenant-isolation round-trip and production migration remain separate acceptance gates. No production deployment or paid infrastructure is performed by this batch.
