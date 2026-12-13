# Batch 217 — Neon branchable Object Storage recovery acceptance

## Verified staging baseline

The connected isolated Executive Visuals staging project was inspected read-only on 2026-12-02:

- PostgreSQL 18 staging branch is ready.
- Neon Object Storage is enabled on that branch.
- The `executive-visuals-media` bucket exists and is configured `private`.
- The project's current Postgres history retention is 21,600 seconds (6 hours).

No branch was created, no bucket or object was changed, no credential was issued, and no project setting was updated during this inspection. The six-hour history setting is recorded as an observed baseline, not a recommendation; any retention increase requires a cost/plan review and explicit approval.

## Correct recovery semantics

Neon Object Storage is generally available and branch-aware. A child Neon branch inherits the parent's buckets and objects as of branch creation. Object Storage uses branch lineage and object versions; writes and deletes on a child branch do not mutate the parent or sibling branches.

Do not conflate these operations:

| Operation | PostgreSQL | Object Storage | Recovery implication |
|---|---|---|---|
| Create child branch | Child starts from parent state at fork | Child inherits buckets and objects at fork | Useful for isolated staging/preview acceptance |
| Instant restore / PITR | Rewinds branch database timeline to selected timestamp/LSN | **Unchanged** | Database and media can represent different points in time |
| Reset from parent | Replaces child databases with parent's current state | Resets child buckets/objects to parent's current state | Destructive to child-local database and media changes; preserve a backup branch if needed |
| Child object write/delete | No database effect by itself | Creates branch-local object version/tombstone | Parent and sibling objects remain unchanged |

Functions are not part of the Postgres PITR timeline and are not changed by Reset from parent.

Official references:
- Neon Object Storage GA and branch lineage: https://neon.com/blog/building-neon-object-storage
- Instant restore: https://neon.com/docs/postgres/backup-restore/branch-restore
- Reset from parent: https://neon.com/docs/guides/reset-from-parent

## Required staging acceptance — not yet executed

The current staging branch has not been mutated to test branch isolation. Run this only after approving a disposable child branch and a unique synthetic object prefix.

1. Record the parent branch ID and current private bucket configuration.
2. Upload a synthetic, non-user-data sentinel to the parent under a unique UUID-scoped key. Record SHA-256 and byte length.
3. Create a disposable child branch from the parent after the sentinel upload. Confirm the child inherited the bucket and sentinel.
4. On the child only, upload a second sentinel and create a tombstone by deleting the inherited sentinel.
5. Verify on the child that the child-only sentinel is readable and the inherited sentinel is hidden.
6. Verify on the parent that the original sentinel is still readable with the original hash, and the child-only sentinel is absent.
7. On a separate disposable child, write a database marker and an Object Storage sentinel. Perform a controlled Instant restore of that child's database to a point before the marker; verify the database marker rewinds but the Object Storage sentinel remains.
8. On another disposable child, write child-local database and Object Storage markers. Perform Reset from parent only after preserving the child state under an explicitly named backup branch; verify the child returns to the parent's current database and Object Storage state.
9. Capture branch IDs, timestamps, hashes, operation IDs, before/after object listings, cleanup results and elapsed time.
10. Delete only the disposable test branches and test objects after evidence is retained. Never run these operations against the production branch or existing shared staging branch.

### Pass criteria

- Child inherits the exact parent bucket and sentinel state at fork.
- Child writes and tombstones are isolated from parent and siblings.
- PITR rewinds Postgres but leaves Object Storage unchanged.
- Reset from parent resets both Postgres and Object Storage to the parent's current state.
- No test touches customer assets, production branches, or shared staging data.
- Cleanup is verified and evidence is retained.

## Launch gate

This runbook corrects the earlier assumption that Object Storage has no branch semantics. It does **not** claim that staging recovery has passed. The real branch-isolation and recovery exercise remains a launch acceptance item.

The six-hour Postgres history window may be insufficient for the business recovery objective. Before launch, agree an RPO/RTO, check the current Neon plan and price for longer retention, and obtain explicit approval before changing the setting. Also retain an independent off-platform backup strategy for media if the business requires recovery beyond Neon branch lineage and availability.
