# Batch 170 — tenant-scoped video approval and atomic enqueue RPCs

**Target:** Executive Visuals isolated Neon staging only.  
**Migration:** `0011_tenant_scoped_video_approval_rpcs.sql`  
**Pull request:** #934  
**Live staging migration:** not yet applied; this PR remains review-only.

## Finding

The dedicated API login has no direct access to the approval, shot, budget-approval or queue tables. The previous multi-shot approval adapter still issued direct table reads and writes, so the restricted login could not complete customer approval registration and job enqueue.

The correction preserves the least-privilege boundary. The trusted server API receives only four exact RPC grants; it does not receive table privileges.

## RPC contract

- `register_video_generation_approval_v1`: validates owner, project, immutable request hash, shot count, per-shot hash, estimated total, aggregate approved ceiling and idempotency before inserting the parent approval and shot ledger.
- `get_video_generation_approval_v1`: returns an approval only for the exact approval, owner and project tuple.
- `get_video_generation_approval_for_enqueue_v1`: returns the parent approval and its ordered shot ledger only for the exact owner.
- `enqueue_approved_video_generation_v1`: locks the approval and shots, verifies the immutable snapshot, creates each budget approval, calls the existing atomic video/credit enqueue RPC, links each job to its shot and returns per-shot receipts. The entire operation is one PostgreSQL transaction.

Every function is `SECURITY DEFINER`, has an empty `search_path`, revokes PUBLIC execution and is granted only to `executive_visuals_api_login`. No direct queue or approval table grants are added. The worker login receives no approval RPC grants.

## Adapter behavior

The application adapter now:
- Registers and reads approvals through the scoped RPCs.
- Calculates customer-credit quotes in the trusted API policy and passes only bounded deterministic reservation values to the atomic database function.
- Uses the database-generated budget approval IDs.
- Removes its previous direct transaction and table SQL.
- Validates returned per-shot job receipts before reporting success.

## CI evidence

The disposable PostgreSQL workflow applies the migration and runs the owner-scope and permission verifier on PostgreSQL 17 and 18. Adapter tests cover registration, owner-scoped reads, atomic enqueue, deterministic customer-credit quotes, idempotency, per-shot ceilings and failure behavior.

## Activation gates

Do not apply migration 0011 to the connected Neon branch or merge PR #934 until all required CI checks pass and the staging change is explicitly approved. After activation, test using two real staging customers before enabling application dispatch.

Remote provider execution and `NEON_STAGING_WORKER_RELEASE_READY` remain disabled until private media round-trip, provider billing and worker readiness have passed. No production database, production Render service, provider credentials, payment settings or paid infrastructure are changed by this PR.
