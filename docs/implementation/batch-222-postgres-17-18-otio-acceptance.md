# Batch 222 — PostgreSQL 17/18 OTIO conform acceptance and restore proof

## Why

The approved OTIO conform path already has a durable approval ledger, an append-only revision store, actor-scoped execution, idempotent replay, parent-revision conflict checks, tenant-aware project authorization and verified revision history. The remaining acceptance gap was that its full PostgreSQL integration tests were not continuously exercised against the supported PostgreSQL major versions, and the transaction rollback / backup-restore guarantees lacked a dedicated release gate.

## Implementation

- Add a dedicated PostgreSQL 17 and 18 CI matrix for the core OTIO conform lifecycle.
- Apply only the isolated core PostgreSQL schema migrations 0001–0006 to disposable CI databases.
- Run the existing end-to-end source → approval → conform → immutable revision → replay integration tests.
- Extend acceptance coverage to inject an audit failure after revision insertion and approval consumption, proving the transaction rolls back both changes together.
- Dump the disposable database, restore into a fresh database, and compare the full ordered revision identity, parent lineage, checksum and approval-state signature.

## Safety

- CI uses disposable PostgreSQL service containers only.
- The workflow does not connect to Neon staging or production.
- No hosted migration, data copy, SQLite cutover, deployment, paid infrastructure, provider call, credit reservation, render, media import or publication is performed.
- Provider execution and publication remain explicitly out of scope for OTIO conform application.

## Verification

The new workflow is exact-head CI evidence, not a claim of success before it completes. The existing tests cover owner/editor versus reviewer/viewer access, tenant isolation, concurrent idempotent apply, stale parent conflicts, immutable snapshots, checksum validation and full-history verification. Batch 222 adds atomic rollback and a real pg_dump/pg_restore round-trip on both PostgreSQL 17 and 18.
