# Batch 538 — unified workflow lifecycle repository contract

## Purpose

Issue #953 requires the active workflow lifecycle to have one asynchronous source-of-truth contract before any runtime cutover. This batch formalizes that contract over the existing durable Neon execution repository and PostgreSQL queue.

## Contract surface

The facade exposes:
- Run admission and provider budget approval.
- Run reads by owner, project, and scope; project run listing.
- Approval resume, cancellation, run/node compare-and-set transitions.
- Lease-fenced job enqueue, claim, renewal, assertion, cancellation checks, deferral, quarantine, recovery, and terminal completion.
- Financial settlement context and atomic finalization.
- Combined readiness and controlled pool shutdown.

Workflow run creation maps to the execution repository's atomic `create` operation, which creates the durable run, job, credit reservation, and provider reservations together. It does not call generic queue enqueue as a second write.

## Safety and scope

This is a contract/composition layer only. It does not replace `server/workflow-executor.mjs`, switch API routes, enable dual writes, change the active SQLite executor, or touch hosted data. No migration or service operation is part of this batch.

The historical SQLite recovery issue remains separate: the source is not assumed recoverable, and no staging restart/deploy may be used to attempt recovery. The full cutover remains blocked until the single-source lifecycle, workspace/timeline, asset authorization, usage ledger, worker settlement, private output publication, and disposable PostgreSQL acceptance are integrated.

## Verification

The contract tests verify complete adapter shape, async delegation, unchanged arguments/results, no split create/enqueue write, readiness degradation, incomplete-adapter rejection, and pool lifecycle ownership.
