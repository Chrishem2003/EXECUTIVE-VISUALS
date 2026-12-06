# Batch 358 — Durable approved OTIO conform revision ledger

## Implemented in this feature branch

- Additive PostgreSQL migration `0004_season_otio_conform_revisions`.
- Tenant-scoped revision snapshots linked to the exact approval, source revision token, plan fingerprint, parent revision, actor, idempotency key and SHA-256 checksum.
- Append-only database trigger; ordinary UPDATE/DELETE is rejected. Cascading project/approval deletion remains possible through the guarded trigger-depth exception.
- Internal-only persistence store. No HTTP route accepts a browser-supplied OTIO document.
- The store locks the approval row, serializes writes per project/series/season with a transaction advisory lock, checks the expected parent revision, writes the immutable snapshot, consumes the approval and records the audit event in one PostgreSQL transaction.
- Duplicate requests return the original revision only when the approval, checksum and plan fingerprint match. Reusing a key or approval for different content fails closed.
- The stored snapshot flips the domain marker from `persisted:false` to `persisted:true`; the caller's in-memory document is not mutated.

## Important remaining integration boundary

This batch creates the durable ledger and trusted server-side persistence boundary. It does **not** yet wire the canonical season assembly/reconciliation executor into the PostgreSQL request lifecycle, because the current public API does not expose authoritative season assembly records. The method must only be called by that server-side executor after it has loaded the authoritative season source, rebuilt the plan, and invoked the conform domain function. Do not expose this method as a generic client timeline-save endpoint.

## Verification

- Focused validation tests run without database access.
- Disposable PostgreSQL integration tests cover tenant-scoped creation, atomic approval consumption, idempotent replay, immutable snapshots, stale-parent conflicts, actor restrictions and audit evidence.
- Migration remains source-controlled only. No hosted database was changed or migrated.

## Release gates

No SQLite-to-PostgreSQL cutover, production deployment, external provider execution, credit reservation, media import, rendering, publication, paid infrastructure or credential changes.
