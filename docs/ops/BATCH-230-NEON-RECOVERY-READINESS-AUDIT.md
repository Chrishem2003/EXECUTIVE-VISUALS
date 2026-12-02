# Batch 230 — Neon recovery readiness audit

## Purpose

This batch adds an executable, read-only inventory of the existing isolated staging project's PostgreSQL point-in-time recovery window, branch lineage, snapshots and automatic snapshot schedule. It does not initiate a restore, create a branch, create/delete a snapshot, change a setting, wake compute intentionally, or modify Object Storage.

## Observed baseline (2026-12-02)

The connected Neon project was inspected through read-only Neon operations:

- Project: `Executive-Visuals-Staging-Isolated` (`hidden-boat-85273783`), AWS US East 2.
- Default staging branch: `br-rapid-cherry-bemy096c`, ready.
- PostgreSQL history retention: `21,600` seconds (6 hours).
- Snapshots: one manual snapshot on the staging branch, `pre-0012-0013-staging-migration-2026-11-30`, created `2026-11-30T16:43:35Z`.
- Automatic snapshot schedule: empty / not configured.
- One child branch was present for migration validation.

No Neon project setting, branch, endpoint, snapshot, bucket, object, credential, or database row was changed by this inspection.

## Implementation

- Script: `scripts/audit-neon-recovery-readiness.mjs`
- Tests: `server/tests/neon-recovery-readiness-audit.test.mjs`
- Workflow: `.github/workflows/neon-staging-recovery-readiness.yml`
- Output artifact: `reports/neon-recovery-readiness.json`

The script makes four bounded HTTPS GET requests only:
1. `GET /projects/{project_id}`
2. `GET /projects/{project_id}/branches`
3. `GET /projects/{project_id}/snapshots`
4. `GET /projects/{project_id}/branches/{branch_id}/backup_schedule`

It validates the exact staging project, region, default branch identity and ready state. It filters snapshots to the exact staging branch, reports snapshot age and schedule, and flags missing recovery evidence. The API key is never returned in the report or error output.

The workflow is manual-only, requires a boolean confirmation (default false), checks out reviewed `main`, uses the protected GitHub `staging` environment, and has read-only repository permissions. It uploads a sanitized JSON report even when the audit finds readiness gaps.

## Current readiness interpretation

The six-hour history window is the observed staging configuration, not an approved production recovery objective. Neon documents a six-hour Free-plan cap; paid Launch supports up to seven days and Scale up to 30 days. Retained history on paid plans is billed at `$0.20/GB-month`. No history-retention change is made here; any increase needs a plan/usage cost review and explicit owner approval.

A snapshot schedule is not configured, and the latest manual staging snapshot is older than 24 hours. The audit reports these as readiness gaps rather than silently creating a schedule or snapshot.

PostgreSQL Instant Restore / PITR does not restore Object Storage. The media recovery track must therefore remain separate: branch-aware Object Storage behavior and an independent off-platform media-backup strategy need their own evidence. This audit intentionally marks off-platform media backup status as `not_assessed`.

The RPO and RTO are not yet approved/measured. A six-hour history window describes the available database history horizon; it does not prove a six-hour business RPO or a tested recovery time.

## Safety boundaries

- Only the exact isolated staging project and default staging branch are accepted.
- All provider calls in the audit are GET requests.
- No Neon restore, reset, branch create/delete, snapshot create/delete, schedule update, project update, SQL mutation, or storage write is present.
- No production project or branch is accepted.
- No paid service or compute is provisioned.
- A successful audit means the inventory ran; `attention_required` is an expected report state until the recovery gaps are resolved.

## Verification

- `npm run verify:neon-recovery-readiness`
- Included in `npm run verify:batch:01`
- `npm run audit:neon-recovery-readiness` runs the live read-only audit when the staging GitHub environment supplies `NEON_API_KEY` and the workflow is manually confirmed.

## Next recovery work

1. Approve the business RPO/RTO before selecting retention or snapshot frequency.
2. Review the current Neon plan and exact incremental history/snapshot costs before changing retention or scheduling backups.
3. Design a separate media backup/export strategy and prove restore checksums independently of database PITR.
4. Run a controlled restore drill only on disposable staging child branches, preserving pre-restore state and collecting timestamps, checksums and cleanup evidence.
5. Update the recovery evidence validator with real measured evidence; do not submit synthetic measurements as completed acceptance.
