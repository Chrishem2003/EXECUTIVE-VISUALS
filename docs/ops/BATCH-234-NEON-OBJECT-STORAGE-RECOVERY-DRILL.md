# Batch 234 — Neon branchable Object Storage recovery drill

## Purpose

This batch adds a manually approved, no-compute acceptance drill for Neon Object Storage branch lineage. It validates that a disposable child inherits a private bucket and its parent's objects, that a child-local tombstone hides an inherited object only on that child, and that a child-only upload does not appear on the parent or siblings.

This is a branch-isolation and recovery-semantics rehearsal. It does not claim an off-provider backup, a complete media disaster recovery strategy, or a measured application RTO.

## Live staging baseline observed 2026-12-02

- Neon project: `hidden-boat-85273783`
- Default staging branch: `br-rapid-cherry-bemy096c`
- Region: `aws-us-east-2`
- Object Storage: enabled
- Bucket: `executive-visuals-media`, private
- Current staging object inventory: empty
- Active branches at inspection: 2

The inventory and branch checks were read-only. No branch, bucket, credential or object was changed during discovery.

## Drill design

The workflow creates exactly two temporary branches:

1. A seed child of the existing staging branch.
2. A test child of the seed branch.

It uses only unique synthetic text sentinels. It does not upload, overwrite or delete customer media.

The drill then:

- confirms the private bucket is inherited by both child branches;
- uploads a synthetic parent sentinel to the seed child;
- confirms the test child inherits that sentinel;
- tombstones the inherited sentinel on the test child;
- uploads a child-only sentinel;
- verifies the seed still sees its original sentinel and cannot see the child-only sentinel;
- verifies the existing staging branch never sees either synthetic object;
- confirms neither disposable branch has a PostgreSQL compute endpoint;
- deletes the exact two run-scoped branches in reverse order and confirms their absence.

Neon documents Object Storage as branch-aware and copy-on-write: a child inherits its parent's bucket/object view at fork, and child writes/deletes are isolated. The drill turns those semantics into a machine-verifiable acceptance test.

## Safety controls

- Exact project, default staging parent, region and private bucket are pinned in code.
- Manual `workflow_dispatch` only; confirmation is a required boolean defaulting to false.
- Workflow runs only from the dedicated Batch 234 branch and protected GitHub `staging` environment.
- Exactly two disposable branches are created; no PostgreSQL compute endpoint is requested.
- The script checks the branch count against a conservative ten-branch ceiling before creation.
- Synthetic object keys are UUID-scoped and generated uniquely per run.
- Parent-scoped Object Storage credentials are used only on descendants; no new credentials are issued or rotated.
- Branch creation is never retried after an ambiguous POST; the unique branch name is reconciled through read-only inventory. Both branches also receive a one-hour provider-side expiry so an interrupted runner does not leave permanent test branches.
- Cleanup deletes only branches whose exact ID, generated name, parent and non-default status are verified.
- Cleanup is confirmed by branch inventory. An unconfirmed cleanup fails the drill and records possible orphan branch IDs.
- No R2 bucket, paid storage service, production resource, migration, deployment or production branch is touched.

## Required protected GitHub staging secrets

- `NEON_API_KEY`: Neon management API access.
- `NEON_STORAGE_ACCESS_KEY_ID`: existing parent-scoped S3 token ID with `storage:write`.
- `NEON_STORAGE_SECRET_ACCESS_KEY`: matching S3 secret.

Do not create or rotate credentials merely to make the workflow pass. If the existing parent credential is unavailable or lacks `storage:write`, stop and review credential setup separately. Secrets are never written into reports.

## Run

From the reviewed Batch 234 branch, manually dispatch **Neon staging branchable Object Storage recovery drill**, review the two-branch confirmation, and approve only when the staging environment and secrets are ready.

Local verification:

```sh
npm run verify:neon-object-storage-recovery
```

Live drill:

```sh
npm run drill:neon-object-recovery
```

The live command refuses to run without the exact target values and both explicit confirmation variables. The GitHub workflow additionally requires the manual boolean confirmation and protected environment.

## Evidence and limits

The sanitized JSON artifact records branch IDs/names, object hashes and sizes, inherited-bucket and object checks, tombstone isolation, child-write isolation, unexpected compute-endpoint detection, cleanup confirmation and elapsed drill time.

The elapsed time measures only this branch/object acceptance workflow. It is not a full application restore RTO. The test also does not prove provider-wide disaster recovery, independent-region recovery, customer asset integrity for a non-empty production-like dataset, or off-provider backup availability.

## Recovery architecture decision

Neon branchable storage gives Executive Visuals an economical first recovery layer for staging and preview workflows. It does not replace independent off-platform backup. Batch 232's R2 offsite backup remains a separate optional layer; it is not provisioned or required for this native branch-recovery drill. Any R2 bucket or credential provisioning remains subject to owner approval and cost review.
