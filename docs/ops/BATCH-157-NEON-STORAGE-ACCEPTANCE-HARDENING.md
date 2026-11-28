# Batch 157 — Neon storage acceptance endpoint binding

## Security change

The live storage acceptance run now treats the configured Neon Object Storage endpoint and bucket as the only valid destination for the temporary signed-download check.

Before issuing a GET, it verifies:
- HTTPS is used by both the configured endpoint and signed URL.
- The signed URL origin exactly matches the configured Neon endpoint origin.
- The URL path exactly matches the configured bucket and randomly generated temporary object path.
- No URL username, password or fragment is present.
- The SigV4 algorithm, credential, date, expiry, signed-host header and 64-character signature fields are present.
- The signed URL expiry is exactly 120 seconds.

The HTTP client is still instructed not to follow redirects. This prevents the acceptance probe from being redirected to an unrelated host.

## Cleanup guarantee

The acceptance run now requires the storage adapter to explicitly return `true` when deleting the temporary object. A false or missing deletion confirmation fails the workflow instead of reporting successful cleanup. It also requires `NEON_STORAGE_BUCKET` explicitly; it no longer silently falls back to a default bucket if the GitHub environment variable is missing.

## Tests

The focused acceptance suite covers:
- successful private upload/read-back/signed-download/checksum/delete;
- cleanup after read-back failure;
- rejecting storage not confirmed private;
- rejecting non-HTTPS URLs;
- rejecting signed URLs on unconfigured HTTPS hosts before any GET;
- rejecting another bucket/object path;
- rejecting an unconfirmed cleanup result.

Run:

```sh
npm run test:neon-storage-roundtrip
```

## Scope

This change only hardens the staging acceptance probe. It does not alter storage credentials, bucket policies, application routes, database schemas, provider execution, Render, or production.
