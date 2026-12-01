# Batch 218 — real HTTP tenant authorization acceptance

## What this batch proves

The new `server/tests/cloud-asset-tenant-http-integration.test.mjs` test boots the actual `server/index.mjs` HTTP server in an isolated temporary directory, registers four independent local-auth identities, and exercises real project-membership and asset routes.

Coverage:
- Owner creates a project and assigns editor and viewer roles; editor upload is allowed.
- Viewer can read the project, list project assets and download an authorized private asset.
- Viewer cannot upload or delete project assets.
- An unrelated account cannot read the project, list its assets, or download its object.
- Viewer cannot manage project membership.
- Owner promotes the viewer to editor; the same identity can then upload.
- Uploaded bytes are verified by SHA-256 through the actual HTTP download route.

All database files and media bytes live under a unique temporary directory and are removed after the test. No external provider, Neon branch, shared staging project, or production account is touched.

## Important boundary

This is real HTTP integration coverage of the application route layer using the local-auth adapter and temporary SQLite database. It is not yet a live Supabase JWT + PostgREST + Neon Object Storage end-to-end test. Existing Supabase auth HTTP coverage remains separate. A staging acceptance run with approved credentials is still required to prove the complete external identity, durable project membership, storage and RLS path.

## Run

```sh
npm run verify:tenant-http
```

No production deployment, migration, or external staging mutation is part of this batch.
