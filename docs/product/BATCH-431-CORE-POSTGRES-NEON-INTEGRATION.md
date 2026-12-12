# Batch 431 — Core PostgreSQL + Supabase/Neon integration

## Purpose

This integration joins the verified Core PostgreSQL workspace/runtime implementation (Batches 377–378) with the Supabase-canonical workflow-definition and durable Neon execution/provider stack (Batches 379–430).

## Canonical responsibilities

- **Supabase:** authenticated project membership, access decisions and canonical workflow definitions.
- **Core PostgreSQL:** tenant-scoped project/workspace runtime persistence and fenced core worker queue.
- **Neon PostgreSQL:** durable workflow executions, checkpoints, provider-operation journals, quotes, reservations and settlement evidence.
- **SQLite:** legacy local application persistence only; legacy workflow dispatch is excluded when either PostgreSQL workflow gate is active.

## Safety defaults

The Core PostgreSQL project gate, Supabase workflow-definition gate, Neon workflow dispatch gate, dedicated worker gate and provider release gates remain disabled by default. No hosted migrations are applied by this integration PR. No production deployment, customer-data transfer, provider spending or billing changes are authorized.

## Integration verification

The candidate combines the following suites:

1. Core PostgreSQL schema, RLS, project/workspace repository and authenticated API contracts.
2. Core PostgreSQL runtime persistence, worker queue, lease fencing, stale-worker rejection and crash recovery.
3. Supabase project access and canonical workflow repository/API contracts.
4. Neon workflow execution, checkpointing, approvals, cancellation, worker recovery and PostgreSQL migrations 0015–0029.
5. Provider quote, credit reservation, actual-cost reconciliation, dubbing/translation webhook recovery and settlement evidence.
6. Private asset upload/publication, Veo reference-image resolution and Vector Studio editor/import contracts.
7. Full application typecheck, production bundle and product verification matrix.

All verification must run against the exact integration commit before this candidate is merged into the canonical feature branch. Hosted staging acceptance remains a separate, explicitly approved milestone.

## Verification status

Exact-head pull-request verification is required before this integration candidate is merged into the canonical feature branch.
