# Batch 225 — Exact Neon staging storage acceptance

## Discovery

The repository had two live Object Storage workflows. One was manual and used the staging GitHub Environment, but it did not pin the project/branch identity in code. The other also had pull-request and push-to-main triggers and used repository-level credentials. That second workflow created an unnecessary path for accidental live storage tests and did not enforce the same staging environment boundary.

Neon Object Storage is branch-scoped. Each branch has its own S3 endpoint; credentials are scoped to a branch and its descendants. Neon documents token IDs in the `nak_live_...` form and S3 secrets in the `nsk_live_...` form. The branch endpoint must be taken from the Neon Console / storage configuration, not inferred from a database compute endpoint.

Official references:
- https://neon.com/docs/storage/get-started
- https://neon.com/docs/storage/authentication
- https://github.com/neondatabase/website/blob/main/content/docs/storage/get-started.md

## Approved staging identity

The live acceptance runner now accepts only this exact target:

- Project: `Executive-Visuals-Staging-Isolated`
- Project ID: `hidden-boat-85273783`
- Branch: `staging`
- Branch ID: `br-rapid-cherry-bemy096c`
- Region: `us-east-2`
- Bucket: `executive-visuals-media` (private)
- Storage endpoint hostname must begin with `br-rapid-cherry-bemy096c.storage.` and end with `.us-east-2.aws.neon.tech`.

The production-capable project `dawn-credit-96457353` and production branch `br-mute-thunder-befc5kjf` are rejected before the storage adapter is constructed.

## Implemented

- Added `validateNeonStorageTarget` and a fixed allowlist for project, branch, region and bucket.
- Requires explicit `NEON_STORAGE_CONFIRMATION=RUN_ISOLATED_STAGING_STORAGE_ACCEPTANCE`.
- Requires HTTPS, exact branch-scoped Neon storage endpoint, no endpoint credentials/path/query/fragment.
- Requires the current Neon scoped credential token formats and never returns or logs credential values.
- Runs the target check before constructing the storage adapter or sending any request.
- The existing live acceptance still checks private unsigned-read denial, authenticated upload, checksum/size/content-type, signed read-back, signed URL origin and expiry, deletion, post-delete denial, and cleanup on ambiguous upload outcomes.
- Added negative tests for production project/branch, wrong region/bucket/endpoint, endpoint spoofing, missing confirmation and malformed credentials.
- Added explicit boolean confirmation to the manual GitHub workflow.
- The workflow now uses only the protected `staging` GitHub Environment and hardcodes the approved non-secret project/branch/region/bucket identity.
- Removed the duplicate workflow that also triggered on pull requests and pushes to `main` with repository-level credentials.

## GitHub Environment configuration

Configure the repository's `staging` Environment with these secrets:

- `NEON_STORAGE_ENDPOINT`: exact branch storage endpoint copied from the isolated staging project's Neon Console Storage connection details.
- `NEON_STORAGE_ACCESS_KEY_ID`: branch-scoped Neon storage credential token ID (`nak_live_...`).
- `NEON_STORAGE_SECRET_ACCESS_KEY`: corresponding S3 secret (`nsk_live_...`).

The workflow supplies the fixed project, branch, region and bucket values itself. Do not configure production-project credentials in this environment. Configure required reviewers on the GitHub Environment if owner approval is required before live storage writes.

## Run

1. Open Actions → **Neon private storage round-trip acceptance**.
2. Select the reviewed Batch 225 branch (or the approved successor branch after merge).
3. Set `confirm_isolated_staging_storage_acceptance=true`.
4. Review the sanitized job output and verify the temporary object was deleted.

## Safety

- Workflow is manual-only and requires an explicit boolean confirmation.
- The runner rejects every target except the exact isolated staging branch and private bucket.
- It does not list or read customer objects; it uses a fresh random owner/project/attempt path.
- It does not modify database rows, migrations, branches, credentials, bucket policy, production resources or deployment configuration.
- No plan upgrade, paid compute, new bucket or infrastructure provisioning is performed.
- A live acceptance result is not claimed until the workflow is run successfully against the hosted staging endpoint.

## Verification

```sh
npm run verify:neon-storage
npm run verify:neon-storage-live
```

The second command is a live integration command and requires the protected staging secrets plus explicit target confirmation. The first is safe to run in CI with fixtures.
