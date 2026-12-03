# Neon workflow asset API and project library

Batch 255 mounts the existing durable Neon asset upload service behind authenticated application HTTP routes. The application passes the authenticated session user ID to the service; project read/write authorization remains inside the service boundary.

## Routes

All routes are under `/api/cloud/workflow-assets` and require an authenticated application session.

| Method | Route | Purpose |
|---|---|---|
| GET | `/api/cloud/workflow-assets?projectId=<uuid>&limit=50` | List up to 100 ready assets in one authorized project |
| POST | `/api/cloud/workflow-assets/uploads` | Reserve an upload and return a short-lived HTTPS PUT capability |
| POST | `/api/cloud/workflow-assets/:assetId/complete` | Verify the stored bytes and atomically register the asset |
| POST | `/api/cloud/workflow-assets/:assetId/cancel` | Cancel a pending upload and hand cleanup to the durable worker |
| POST | `/api/cloud/workflow-assets/:assetId/download-url` | Issue a short-lived private download URL after read authorization |

## Upload flow

1. The browser requests an upload capability with `projectId`, `originalName`, `mediaType`, `byteSize` and optional bounded metadata.
2. The API authorizes project write access, persists the upload intent, and returns only the signed PUT URL and exact signed headers. The internal object path is not returned by the HTTP adapter.
3. The browser sends the file directly to the private Neon bucket using the returned headers.
4. The browser submits the asset ID, project ID, original name, media type, byte size and SHA-256 digest to the completion route.
5. The server streams and verifies the stored object, checks the signed tenant metadata and file signature, then commits the ready asset through the durable PostgreSQL RPC.

The upload route remains blocked until the configured storage readiness, exact-origin bucket CORS and create-only conditional PUT acceptance checks pass. A route being mounted does not imply hosted upload readiness.

## Asset library

The list RPC is a narrow SECURITY DEFINER function. It filters by owner and project, returns only ready and non-deleted assets, caps page size at 100, and omits storage object paths. The API login receives execute permission but no direct table read. The worker login receives no list RPC permission.

## Operational notes

- Cancellation leaves a durable cleanup intent. The lease-fenced worker performs idempotent private-object deletion and records completion/retry state.
- Signed upload/download URLs are bearer capabilities; do not log or persist them in audit events.
- Audit events record upload reservation, verified completion, cancellation and private download-URL issuance. They include the asset ID, project ID, media type, byte size, cleanup status and download-link TTL where applicable, never the signed URL.
- The route adapter fails closed with 503 when the Neon workflow asset service is unavailable.
- Migrations 0021, 0022 and 0023 must be applied in order to the isolated staging database before the complete feature can become ready.


## Isolated staging acceptance

Run the real storage acceptance only against the dedicated Neon staging branch and its private `executive-visuals-media` bucket:

```sh
npm run test:neon-storage-roundtrip
npm run accept:neon-storage-roundtrip
```

The live command requires `NEON_STORAGE_ENDPOINT`, `NEON_STORAGE_REGION`, `NEON_STORAGE_ACCESS_KEY_ID`, `NEON_STORAGE_SECRET_ACCESS_KEY`, `NEON_STORAGE_BUCKET` and `NEON_STORAGE_CORS_ORIGIN`. The origin must be the exact HTTPS origin of the staging application, without a path. Never use production credentials or a production bucket for this test.

The acceptance performs an OPTIONS preflight for the browser's PUT method and signed headers and requires an exact `Access-Control-Allow-Origin` match (wildcard origins are rejected). It then issues a short-lived signed PUT with create-only and owner/project/asset/size metadata headers. It replays the same capability with different bytes and requires HTTP 412 specifically; HTTP 2xx would prove the create-only condition is not enforced, while other errors do not count as proof. After the rejected overwrite it verifies anonymous GET is denied with HTTP 401/403, verifies authenticated read-back and metadata/SHA-256 still match the first upload, downloads through a short-lived signed GET, and deletes the unique temporary object. The command fails if cleanup is not acknowledged. A successful receipt includes `conditionalPutVerified: true`; only after this live staging test succeeds may the operator attest `NEON_WORKFLOW_ASSET_CONDITIONAL_PUT_VERIFIED=true`. This proves the storage endpoint's CORS, signed-URL and create-only write contract; it does not replace a real browser upload test against the deployed staging application.
