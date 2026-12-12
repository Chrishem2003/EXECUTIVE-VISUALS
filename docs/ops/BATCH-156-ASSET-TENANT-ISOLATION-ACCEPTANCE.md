# Cloud asset tenant-isolation acceptance — Batch 156

## Purpose

Add a focused regression gate around the existing cloud asset repository's owner/project authorization boundary. The test suite uses deterministic in-memory storage and metadata adapters; it does not contact Neon, Supabase, or production services.

## Security cases covered

- A personal asset owned by tenant A is indistinguishable from a missing asset to tenant B.
- A project asset is not readable by a user who is not an authorized project member, even when its metadata row exists.
- A user denied project read access cannot obtain a signed object URL.
- A user denied project read access cannot list project assets.
- A user denied project write access cannot upload object bytes or insert asset metadata.
- A user denied project write access cannot tombstone metadata or physically remove an object.
- Permission-service failures do not fall back to granting object access.

## Existing boundary reused

Tests exercise `createCloudAssetRepository` from `server/cloud-assets.mjs`. The repository's existing `authorize` callback remains the policy decision point; the tests verify that denial occurs before sensitive storage or metadata mutations. Existing authorizer tests separately cover owner, editor, reviewer, viewer and malformed-identity decisions.

## Run

```sh
npm run test:asset-tenant-isolation
```

The focused suite is added to the normal CI build job.

## Scope and limitations

This is a repository-boundary regression suite, not a live two-user Neon/PostgREST integration test. It does not prove production database RLS, actual branch credentials, signed URL revocation, or end-to-end UI/API identity propagation. Those require the isolated staging project and real disposable user identities. No customer data or credentials are used.
