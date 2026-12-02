# Batch 231 — Neon PostgreSQL PITR branch rehearsal

## Purpose

This batch adds a manually approved, compute-free rehearsal of Neon's historical branch creation for the isolated Executive Visuals staging project. It creates one temporary child branch from a supplied timestamp in the staging branch's retained history, waits for the child branch to become ready, verifies the exact branch lineage, deletes only that uniquely named child, and confirms deletion.

This is a PITR branch-creation and cleanup rehearsal. It is not a production restore, not an in-place restore, and not yet a database row-level integrity drill.

## Provider behavior

Neon supports point-in-time branching through `POST /projects/{project_id}/branches` with `branch.parent_id` and `branch.parent_timestamp` (RFC 3339). The branch is created without a compute endpoint when `endpoints` is omitted. This avoids intentional compute provisioning and lets the rehearsal verify the provider's historical branch operation and lifecycle without starting a database compute.

Neon Instant Restore overwrites all data and schema on its target branch and creates a pre-restore backup branch; Object Storage is not part of the PostgreSQL timeline. This rehearsal deliberately uses a separate child branch rather than the destructive restore endpoint.

## Exact staging scope

- Project: `hidden-boat-85273783`
- Region: `aws-us-east-2`
- Parent branch: `br-rapid-cherry-bemy096c` (`staging`, default branch)
- Child branch name prefix: `ev-pitr-drill-`
- The requested restore point must be earlier than now and within the project's currently observed `history_retention_seconds`.

## Implementation

- Script: `scripts/run-neon-pitr-branch-rehearsal.mjs`
- Tests: `server/tests/neon-pitr-branch-rehearsal.test.mjs`
- Workflow: `.github/workflows/neon-staging-pitr-rehearsal.yml`
- Output artifact: `reports/neon-pitr-rehearsal.json`

The runner:
1. Requires exact project, parent branch, region, API key, timestamp and explicit create/delete confirmation.
2. Reads project and parent branch metadata and checks the requested timestamp is inside the current history window.
3. Creates one uniquely named historical child branch with no compute endpoint.
4. Never retries a non-idempotent branch-creation POST. If the response is ambiguous, it reconciles the unique branch name through a read-only branch inventory request.
5. Waits for the exact child branch to reach `ready`, validating its ID, name and parent on each read.
6. Deletes only the branch whose ID, generated name and parent lineage all match the run.
7. Confirms the deleted branch is absent from the project branch inventory.
8. Reports measured branch-operation elapsed time, parent LSN when returned, and cleanup status.

If identity cannot be proven, the script refuses deletion. If cleanup fails, the run fails and reports `failed_cleanup_unconfirmed`; it never reports a successful rehearsal while the temporary branch may remain.

## Safety and limitations

- Manual workflow dispatch only; confirmation is a required boolean defaulting to false.
- Workflow is restricted to the dedicated Batch 231 branch and protected GitHub `staging` environment.
- No production project, branch, restore endpoint, SQL mutation, migration, or Object Storage operation is used.
- No compute endpoint is created.
- Branch creation can still incur storage/branch usage. Review current plan limits and usage before approving a live run; no paid plan or service is provisioned by this PR.
- The workflow requires `NEON_API_KEY` in the protected staging environment and an explicit UTC historical timestamp.
- PostgreSQL row counts, checksums and application-level consistency are `not_run_no_compute_endpoint`. A separate, cost-approved compute-backed drill is required to prove logical data integrity.
- Object Storage recovery remains a separate track; a PostgreSQL PITR operation does not restore media objects.

## Verification

- `npm run verify:neon-pitr-rehearsal`
- Included in `npm run verify:batch:01`
- `npm run rehearsal:neon-pitr` performs the live branch rehearsal only when all confirmation and target environment variables are supplied.

## Acceptance criteria

A successful run must:
- create exactly one child from the requested historical point;
- observe that child reach `ready`;
- preserve the exact staging parent ID;
- capture the provider's parent LSN when available;
- delete the exact temporary child;
- independently confirm the child no longer exists;
- produce a sanitized evidence report with elapsed time and explicit limits.

A successful branch rehearsal does not by itself establish an RPO or a complete RTO for database recovery. The elapsed time here measures only branch creation/readiness/cleanup and must not be presented as an application restore-time objective.
