# Batch 232 — Independent media offsite backup and restore

## Purpose

Batch 232 adds an independent backup path for private Executive Visuals media. Neon Object Storage remains the active staging source. A dedicated Cloudflare R2 bucket is the proposed offsite destination. PostgreSQL PITR and Neon Object Storage branch recovery remain separate recovery mechanisms.

This batch adds the code and manually dispatched workflows. It does not create an R2 bucket, issue credentials, copy customer files, or claim that a live backup has completed.

## Connected-account discovery and cost gate

A read-only inspection of the connected Cloudflare account found no R2 buckets. No bucket, token, or paid service was created.

Cloudflare's published Standard R2 allowance currently includes 10 GB-month storage, 1 million Class A operations and 10 million Class B operations per month; internet egress is free. Usage beyond the allowance is billable. This is a usage allowance, not unlimited backup capacity. The backup workflow therefore defaults to an 8,000,000,000-byte total-copy ceiling and does not change any Cloudflare billing or plan setting.

Before a live run, the owner must explicitly create a dedicated private bucket named `executive-visuals-backups`, create a bucket-scoped S3 token, and review the expected storage and operation usage. Do not reuse the active media bucket as its own backup destination.

## Implemented components

- `server/media-offsite-backup.mjs`
  - bounded inventory, per-object and total-byte caps;
  - UUID-scoped immutable backup paths;
  - streamed source download to temporary files;
  - source ETag checks before and after streaming to detect changes during backup;
  - SHA-256 source digest and destination read-back verification;
  - versioned per-run JSON manifest;
  - cleanup of partial destination writes on failed backup;
  - restore from an independently stored manifest;
  - non-destructive restore by default: matching existing objects are skipped and conflicting existing objects are refused;
  - overwrite requires a separate explicit boolean and confirmation token.
- `server/neon-object-storage.mjs`
  - signed, paginated ListObjectsV2 inventory;
  - streamed download with byte limits and SHA-256;
  - HEAD existence checks for safe restore.
- `server/cloudflare-r2-storage.mjs`
  - streamed private downloads;
  - destination read-back checksum verification;
  - HEAD existence checks;
  - signed ListObjects-compatible request support for future inventory use.
- `scripts/run-neon-media-offsite-backup.mjs`
- `scripts/restore-neon-media-offsite-backup.mjs`
- `.github/workflows/neon-staging-media-offsite-backup.yml`
- `.github/workflows/neon-staging-media-offsite-restore.yml`

## Backup layout and evidence

Each run receives a random UUID. Media bytes are stored under deterministic content-addressed keys `<owner-or-project-uuid>/<asset-uuid>/<sha256>/<remaining-source-path>`, so repeated backups reuse already verified identical objects and changed content receives a new immutable key. Each run gets a separate manifest at `<backup-run-uuid>/<backup-run-uuid>/manifest.json`.

The manifest records provider/bucket identities, timestamps, object count, total bytes, source and destination object keys, content types, byte lengths and SHA-256 digests. It does not include credentials, signed URLs, or user-facing metadata. The workflow artifact stores only a sanitized receipt containing the manifest locator and digest.

The backup engine checks the source object ETag against the inventory before and after download, refusing objects that change during the run. It inventories the dedicated R2 bucket before copying and enforces the 8,000,000,000-byte cap against existing usage plus new objects and the new manifest. It reuses a content-addressed object only after a full destination SHA-256 read-back succeeds. It verifies every newly uploaded destination object by downloading it again and calculating SHA-256. A manifest is written only after all objects pass read-back verification, and the manifest itself is then read back and verified.

## Required protected GitHub `staging` environment secrets

Source Neon Object Storage:
- `NEON_STORAGE_ENDPOINT`
- `NEON_STORAGE_REGION`
- `NEON_STORAGE_ACCESS_KEY_ID`
- `NEON_STORAGE_SECRET_ACCESS_KEY`

Dedicated R2 backup bucket:
- `R2_ACCESS_KEY_ID`
- `R2_SECRET_ACCESS_KEY`


The Cloudflare account ID is pinned in the workflow to the connected account; it is not a secret. The Neon source endpoint must use the exact `br-rapid-cherry-bemy096c.storage.*.us-east-2.aws.neon.tech` host pattern, the `us-east-2` region and branch-scoped `nak_live_` / `nsk_live_` credentials. Each manual workflow also requires a separate boolean confirmation that the R2 bucket has no public `r2.dev` domain or custom domain enabled.

Bucket names are fixed by the workflow:
- Source: `executive-visuals-media`
- Destination: `executive-visuals-backups`

Use a Cloudflare S3 token scoped to Object Read & Write on the dedicated backup bucket only. Keep all values in the protected environment; never expose them in browser variables, repository files, workflow artifacts, logs, or chat.

## Manual execution

Backup:
1. Confirm the dedicated private R2 bucket exists and the protected staging secrets are configured.
2. Review the connected R2 usage and the size of the Neon staging media inventory.
3. Dispatch `Neon staging media offsite backup` from the reviewed Batch 232 branch while this PR is under review, or from `main` after the PR has been merged.
4. Leave the confirmation unchecked until the owner approves the staging media copy.
5. Review the receipt and retain its `manifestPath` and `manifestSha256`.

Restore:
1. Dispatch `Restore verified R2 media backup to Neon staging` from the reviewed Batch 232 branch while this PR is under review, or from `main` after the PR has been merged.
2. Supply the exact manifest path and SHA-256 from a successful backup receipt.
3. Confirm the staging restore.
4. The restore runner preflights and checksum-verifies every backup object before its first destination write. Conflicts are detected before publication; if a later write or verification fails, attempted writes are rolled back in reverse order and verified. A sanitized success or failure receipt is uploaded even when rollback is needed.
5. Leave `allow_overwrite_existing_staging_media` false for normal recovery. Existing matching objects are skipped; conflicting objects cause a safe failure.
6. Only enable overwrite after reviewing the conflict and separately approving replacement of existing staging media.

Both workflows are manual-only, require the protected `staging` environment, are restricted to the reviewed Batch 232 or Batch 235 branches (or `main` after merge), and never target production. They do not provision compute, buckets, credentials, billing plans or application deployments.

## Limits and recovery caveats

- Current adapter maximum object size is 250 MiB by default; current workflow total backup cap is 8,000,000,000 bytes and 10,000 objects.
- This is a one-way independent copy, not continuous replication or immutable/WORM retention.
- Content-addressed objects are retained across backup runs so older manifests remain restorable. The workflow does not automatically delete old backups; when the dedicated bucket approaches its cap, new runs fail closed until an owner-approved retention/pruning policy is implemented.
- The R2 bucket is not yet present in the connected account; no live offsite copy has been performed.
- Neon Object Storage listing and read credentials must be scoped to the isolated staging branch.
- A complete restore drill must be performed against a disposable staging copy before paid launch. The Batch 235 transaction guard protects object-level restore execution but does not by itself prove a complete database-and-media recovery or measured RTO.
- A backup is not proven until the live workflow succeeds and a separate restore/read-back drill passes.
- R2 Standard free allowances are monthly and shared at account level; media backups may exceed them. No spending limit or billing lock is assumed.
- PostgreSQL records and media objects are separate. This workflow backs up objects only; database metadata, user permissions, billing state and audit ledgers remain covered by their own database backup/recovery controls.

## Verification

```sh
npm run verify:media-offsite-backup
npm run verify:neon-storage
npm run verify:batch:01
```

A passing CI run verifies the backup and restore logic using test doubles. Only a manually approved live workflow and a successful restore drill establish real provider evidence.
