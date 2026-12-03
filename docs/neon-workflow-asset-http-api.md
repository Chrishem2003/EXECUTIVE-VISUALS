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
3. Before hashing or transmitting the file, the browser validates the signed capability: HTTPS Neon Object Storage host, canonical private bucket, owner/project/asset-bound object path, exact SigV4 query shape, exact signed-header set, signature format, 30–900 second expiry and the durable reservation expiry. It rejects duplicate query parameters, redirects to arbitrary hosts, expired capabilities and mismatched metadata without sending file bytes.
4. The browser sends the file directly to the private Neon bucket using the returned headers, with browser credentials disabled.
5. The browser submits the asset ID, project ID, original name, media type, byte size and SHA-256 digest to the completion route.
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

The acceptance performs an OPTIONS preflight for the browser's PUT method and signed headers and requires an exact `Access-Control-Allow-Origin` match (wildcard origins are rejected). It then issues a short-lived signed PUT with create-only and owner/project/asset/size metadata headers. It replays the same capability with different bytes and requires HTTP 412 specifically; HTTP 2xx would prove the create-only condition is not enforced, while other errors do not count as proof. After the rejected overwrite it verifies anonymous GET is denied with HTTP 401/403, verifies authenticated read-back and metadata/SHA-256 still match the first upload, downloads through a short-lived signed GET, and deletes the unique temporary object. The command fails if cleanup is not acknowledged. A successful result is a machine-readable acceptance receipt containing the exact storage endpoint, bucket, staging origin, verification timestamp and individual test outcomes. Set `NEON_STORAGE_CORS_ORIGIN` to the same exact HTTPS application origin, then store the complete JSON output in the staging runtime variable `NEON_WORKFLOW_ASSET_ACCEPTANCE_RECEIPT`. Do not set the legacy boolean readiness flags. The runtime validates the receipt against its active branch endpoint, canonical bucket and configured origin, requires a verification age of no more than seven days, and fails closed for missing, malformed, stale or mismatched receipts. A receipt with CORS verified but conditional PUT unverified can authorize private downloads, but it cannot authorize new browser uploads. Re-run acceptance after the receipt expires or whenever the branch endpoint, bucket or application origin changes. This proves the storage endpoint's CORS, signed-URL and create-only write contract; it does not replace a real browser upload test against the deployed staging application.


## Acceptance receipt and runtime gate

The acceptance command prints a JSON receipt only after all required checks and temporary-object cleanup succeed. The receipt contains no storage credential, signed URL or object path. Copy the complete JSON object into the isolated staging environment variable `NEON_WORKFLOW_ASSET_ACCEPTANCE_RECEIPT`; set `NEON_STORAGE_CORS_ORIGIN` to the same HTTPS origin used during acceptance.

The runtime binds the receipt to the active storage endpoint, bucket and application origin, rejects timestamps more than five minutes in the future or older than seven days, and checks the private-read, upload, download, checksum and cleanup outcomes. CORS verification gates private download URL issuance. Conditional PUT verification additionally gates browser upload capability issuance. The previous independent `NEON_WORKFLOW_ASSET_CORS_VERIFIED` and `NEON_WORKFLOW_ASSET_CONDITIONAL_PUT_VERIFIED` boolean toggles are no longer accepted as readiness evidence.


The browser-side signed-URL validator is a defense-in-depth boundary, not a substitute for the server-side SigV4 signature or the hosted staging acceptance. It accepts only the documented Neon storage hostname family and the canonical private bucket, verifies the tenant path against the signed metadata headers, and checks that the signed request is the exact PUT/header contract emitted by this service. The browser never receives Neon storage credentials.


## Workflow inspector upload controls

The workflow inspector's Upload and Reference nodes expose a project-scoped file picker that uses the same authenticated upload-intent API and browser-side Neon signed-URL validator as the asset service. The control accepts only the server-supported media types and files up to 250 MiB, shows direct-upload progress, supports cancellation, and refreshes the current project's verified asset list after a successful server-side completion. Cancellation calls the durable upload-cancel route so the cleanup worker can remove any object that may have reached storage before the browser stopped.

The control is not a readiness bypass. If the isolated staging runtime has no valid, current acceptance receipt or the storage endpoint/CORS/conditional-write checks are incomplete, the upload intent endpoint returns the normal fail-closed 503 response. The UI explains that hosted acceptance is required; it does not switch to public storage, local temporary files, or another provider.


The same inspector library also offers an **Open private file** action for each verified asset. It requests a fresh tenant-authorized download capability from the server, validates the exact Neon branch host, bucket, owner/project/asset path, SigV4 host-only signature contract and expiry, then opens the short-lived URL in a separate tab. The download URL is never stored in the workflow graph or audit record. If the popup is blocked, the user is asked to allow it; if download readiness is not verified, the request fails closed.
