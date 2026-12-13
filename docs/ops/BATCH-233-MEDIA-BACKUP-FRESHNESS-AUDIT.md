# Batch 233 — Media backup freshness, integrity and RPO audit

## Purpose

Batch 233 adds a read-only audit of the independent media backup created by Batch 232. It measures the age of the latest successful backup manifest, inventories dedicated R2 bucket usage, checks that every manifest-referenced object still exists at the expected size, and optionally downloads every object to verify SHA-256.

The audit reports media recovery-point age (RPO). It deliberately does not claim a recovery-time objective (RTO): RTO remains unmeasured until a complete restore drill is performed.

## Current infrastructure gate

The connected Cloudflare account was inspected read-only and has no R2 buckets. No R2 bucket, credential, plan, or paid service was created. Consequently, this audit cannot produce live provider evidence yet.

The workflow is manual-only and requires the owner to create and secure the dedicated private `executive-visuals-backups` bucket, configure its bucket-scoped S3 credentials in the protected GitHub `staging` environment, and confirm at dispatch that no public `r2.dev` or custom domain is enabled.

## Implemented

- `server/media-backup-audit.mjs`
  - validates the latest manifest using the Batch 232 schema validator;
  - discovers the latest manifest from R2 inventory metadata;
  - calculates backup age against a configurable RPO threshold;
  - inventories current bucket object count and total bytes;
  - enforces the 8,000,000,000-byte dedicated-bucket ceiling;
  - checks every latest-manifest object for existence and size;
  - optionally downloads every referenced object and verifies its SHA-256;
  - reports missing manifests, stale backups, integrity failures and budget overruns;
  - explicitly reports RTO as `not_measured_full_restore_drill_required`.
- `scripts/audit-media-offsite-backup.mjs`
- `.github/workflows/neon-staging-media-backup-audit.yml`
- `server/tests/media-backup-audit.test.mjs`

## Audit modes

Default metadata mode performs:
- private R2 bucket readiness check;
- paginated bucket inventory;
- latest manifest download and manifest validation;
- backup age and bucket usage calculation;
- HEAD checks for all objects referenced by the latest manifest.

Optional full SHA-256 mode downloads every object referenced by the latest manifest and recalculates its digest. It has a separate explicit confirmation because it increases request volume and transfer work. R2 egress is free under published pricing, but request allowances and storage allowances remain limited.

## RPO and RTO interpretation

- The default media RPO alert threshold is 24 hours. The workflow input allows the owner to choose a different threshold.
- `fresh` means the latest manifest is within the selected age threshold, all referenced objects pass the selected integrity mode, and the dedicated bucket remains within the configured byte ceiling.
- `stale` means the latest successful backup is older than the selected threshold.
- `integrity_failure` means one or more referenced objects are missing or fail the selected checks.
- `over_budget` means the dedicated R2 bucket exceeds the configured 8,000,000,000-byte ceiling.
- `missing` means no backup manifest is present.
- RTO is not inferred from backup age or branch creation time. It remains unmeasured until a complete database-and-media restore exercise records start, completion, and application validation times.
- Database PITR history retention is checked separately by Batch 230's Neon recovery readiness audit.

## Protected GitHub environment

The workflow uses only the protected `staging` environment and the pinned Cloudflare account. Required secrets:
- `R2_ACCESS_KEY_ID`
- `R2_SECRET_ACCESS_KEY`

The workflow fixes the bucket name to `executive-visuals-backups`. The owner must separately confirm that the bucket is private at dispatch. No Neon storage credentials or production credentials are used by this read-only audit.

## Run

1. Confirm the dedicated R2 bucket exists and remains private.
2. Dispatch **Audit media offsite backup freshness** from the reviewed Batch 233 branch, or from `main` after merge.
3. Confirm the read-only audit and bucket privacy.
4. Keep full object checksum verification disabled for routine checks unless a complete read-back is explicitly approved.
5. Review the JSON artifact. A non-`fresh` result fails the workflow while preserving the audit report.

## Safety and limits

- Manual-only; no scheduled runs, writes, deletes, uploads, restores, compute creation, or production access.
- Default mode performs metadata checks only; full SHA-256 mode is separately confirmed.
- The 8,000,000,000-byte cap applies to the dedicated bucket, not all account-wide R2 usage. Review account-wide usage before each live run.
- The audit checks the latest backup manifest, not every historical manifest.
- Content-addressed backup objects are retained; this audit does not prune backups or change lifecycle rules.
- The audit's manifest hash is calculated from the object retrieved from R2. It is not a separate digital signature or tamper-proof external trust anchor.
- R2's published free allowances are limited; overages can be billed. No billing or plan settings are changed here.

## Verification

```sh
npm run verify:media-backup-audit
npm run verify:media-offsite-backup
npm run verify:batch:01
```
