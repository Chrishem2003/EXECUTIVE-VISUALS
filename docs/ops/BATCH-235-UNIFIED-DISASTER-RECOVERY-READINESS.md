# Batch 235 — Unified disaster recovery readiness

## Purpose

Batch 235 combines the read-only PostgreSQL recovery readiness audit from Batch 230 with the offsite media backup freshness and integrity audit from Batch 233. It produces one evidence report showing whether the database recovery window and media recovery point are both acceptable, what remains blocked, and what must happen before a full recovery drill.

The report deliberately never declares the product launch-ready. End-to-end RTO remains unmeasured until a complete isolated database-and-media restore is executed and the application is validated.

## Included evidence

### PostgreSQL
- Exact Neon staging project, default branch and region identity.
- Current PostgreSQL history-retention window.
- Latest snapshot metadata and freshness.
- Automatic snapshot schedule metadata.
- Existing Neon recovery-readiness gates.

### Media
- Latest offsite media backup manifest and completion time.
- Media RPO age against the configured threshold.
- Dedicated R2 bucket object count and byte usage.
- Missing-object and metadata-integrity checks.
- Optional full SHA-256 read-back of every object, separately confirmed.

### Combined result
- Removes the obsolete “off-platform object storage not assessed” gate when a media audit is supplied.
- Adds critical gates for missing media backups, integrity failures and storage-budget overruns.
- Adds a warning for a stale media backup.
- Preserves critical PostgreSQL recovery blockers.
- Always records that RTO has not yet been measured.
- Produces separate PostgreSQL, media and unified JSON evidence files.

## Status interpretation

- `blocked`: a critical database or media recovery gate remains.
- `attention_required`: no critical gate remains, but a warning or unmeasured RTO remains.
- `ready_for_recovery_drill`: no critical or warning gates remain; a full drill is still required before launch readiness.
- `launchReady` remains `false` until the end-to-end restore drill and RTO validation are completed.

## Workflow

**Unified Executive Visuals disaster recovery readiness** is a manual-only GitHub Actions workflow, restricted to the protected `staging` environment and exact approved Neon and Cloudflare identities.

Required protected secrets:
- `NEON_API_KEY`
- `R2_ACCESS_KEY_ID`
- `R2_SECRET_ACCESS_KEY`

The Cloudflare account ID and R2 bucket name are pinned in the workflow. The owner must separately confirm that the dedicated bucket has no public `r2.dev` or custom-domain access.

Default mode uses metadata checks for media objects. Full SHA-256 read-back requires a separate confirmation because it downloads every object. No database writes, object uploads, deletes, restores, compute provisioning, migrations, production access or deployments occur.

## Current infrastructure limitation

The connected Cloudflare account currently has no R2 buckets. The workflow therefore cannot yet produce a successful live combined report. No bucket, credentials, plan or paid service has been created. The owner must create the dedicated private R2 bucket and configure bucket-scoped credentials in the protected staging environment before live execution.

## Run

1. Ensure the private R2 bucket and protected staging secrets have been configured.
2. Dispatch the workflow from the reviewed Batch 235 branch, or from `main` after merge.
3. Confirm the read-only audit and bucket privacy.
4. Keep full media checksum verification disabled unless a full object read-back is explicitly approved.
5. Review all three JSON artifacts. A blocked report fails the workflow; an attention-required report preserves the evidence but still records that RTO is not measured.

## Verification

```sh
npm run verify:unified-disaster-recovery
npm run verify:media-backup-retention
npm run verify:media-backup-audit
npm run verify:media-offsite-backup
npm run verify:batch:01
```
