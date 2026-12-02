# Batch 229 — Neon branchable Object Storage isolation acceptance

## Why this batch exists

The isolated staging Neon project already has a private `executive-visuals-media` bucket. The regular upload/read/delete acceptance verifies one branch, but it does not prove that a child branch inherits objects or that child tombstones and writes remain isolated from the parent.

Neon Object Storage follows branch lineage. A child inherits the parent's bucket/object state at fork; child writes and deletes must not mutate the parent. This batch adds a separately gated live acceptance for that behavior.

## Exact target and gates

The live workflow is `.github/workflows/neon-storage-branch-isolation.yml` and is manually dispatched only from reviewed `main`. It requires:
- an explicit boolean confirmation, default false;
- the protected GitHub `staging` environment;
- the exact existing isolated staging project and parent branch IDs;
- the exact private bucket and Frankfurt/US East 2 endpoint identity;
- a Neon API key and parent-branch scoped storage credentials stored only as GitHub environment secrets.

The script independently validates all of these values before making any network request. It does not print or return credentials.

## Live acceptance sequence

1. Verify the exact staging parent bucket is available and private.
2. Upload a tiny, random, UUID-scoped parent sentinel. Record its SHA-256 and size.
3. Create one uniquely named child branch from the exact staging parent. The API request deliberately omits compute endpoints.
4. Wait for the exact child branch to become ready and verify its project ID, parent ID, name and non-default status.
5. Derive the child Object Storage endpoint from the verified parent endpoint and returned child branch ID.
6. Verify the child inherited the parent sentinel with identical bytes and metadata.
7. Upload a separate child-only sentinel and verify its checksum.
8. Delete the inherited parent sentinel on the child, creating a child-local tombstone.
9. Verify the inherited sentinel is hidden on the child but remains byte-identical on the parent.
10. Verify the child-only sentinel is absent from the parent.
11. Delete only the uniquely named disposable child branch after checking it has no children, then verify deletion.
12. Delete the parent sentinel and verify cleanup.

## Failure and cleanup behavior

- The script marks parent/child writes as attempted before issuing PUT requests, so it tries cleanup even if a network failure happens after remote commit.
- If branch creation times out after Neon created the branch, it lists branches and discovers only the unique run-specific name under the exact parent.
- It refuses to delete a branch whose identity no longer matches the run, a default branch, or a branch with children.
- If deletion cannot be confirmed, it reports cleanup failure instead of claiming success.
- If a child-only sentinel is unexpectedly visible on the parent, the cleanup path removes only that unique run-scoped key from the parent before removing the parent sentinel.
- A failure report contains only safe branch identifiers, hashes and error codes; it never includes the Neon API key, S3 token, secret access key, or signed URL.

## Scope boundaries

This acceptance tests branch inheritance and copy-on-write Object Storage isolation only. It does not run Instant restore/PITR or Reset from parent. Those operations have different semantics and can overwrite branch data; they require a separate owner-approved recovery exercise and preserved evidence.

The workflow is not run automatically by CI or by this PR. A human must dispatch it from `main` and confirm that the temporary parent write and disposable child-branch deletion are intended.

No production branch is accepted by the validator. No production bucket, production database, application deployment, schema migration, credential rotation, paid compute endpoint or paid service is created or modified by this batch. A child branch is created without a compute endpoint; branch/storage usage still counts against the connected Neon plan and must be reviewed before dispatch.

## Verification

- `npm run verify:neon-storage-branch-isolation`
- Included in `npm run verify:neon-storage` and `npm run verify:batch:01`
- Workflow contract tests prove manual-only execution, exact staging target, secret references and absence of restore/reset operations.

A successful CI run validates the automation contract. Only a successful manual workflow run constitutes live branch-isolation evidence.
