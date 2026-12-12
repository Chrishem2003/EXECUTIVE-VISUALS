# Batch 319 — Enforced Production Budget Governance

## Purpose

Connect the published Production Control Centre policy to the isolated Neon workflow financial admission boundary. A policy is no longer merely a dry-run configuration when the guarded Neon quote path is enabled.

## Implemented

- Adds an exact-version production-policy quote guard for Neon workflow provider nodes.
- Requires the immutable workflow snapshot to select `productionPolicy.policyId` and `productionPolicy.version`.
- Resolves the exact owner-scoped published policy before a provider quote can proceed.
- Enforces modality enablement, provider/model allowlists and denylists, USD quote validity, and per-generation cost ceilings before approval resolution.
- Synchronizes the selected modality's monthly spend and concurrency ceilings into the Neon provider budget policy.
- Adds Neon migration 0029 with modality-scoped monthly spend and active reservation concurrency enforcement.
- Database triggers serialize reservations across provider/model routes within the same owner/project/modality and enforce caps for both legacy video jobs and durable workflow reservations.
- Monthly accounting includes settled provider costs from both cost ledgers plus outstanding reserved amounts; active reservations count toward concurrency until settlement or verified release.
- Adds an explicit `NEON_WORKFLOW_REQUIRE_PRODUCTION_POLICY=true` runtime gate. The flag requires a trusted exact-policy resolver; custom quote services cannot bypass the guard.
- The workflow workspace now lists published Production Control Centre policies and pins an exact policy ID/version into the saved workflow graph, which becomes part of the immutable execution snapshot.
- The authenticated Neon staging application wrapper resolves that selection against the existing SQLite policy registry when the mandatory gate is enabled; it does not accept policy content from the browser.
- Adds tests for route restrictions, modality disablement, per-generation caps, owner/version scope, runtime fail-closed behavior, and migration contracts.

## Enforcement details

The existing lifetime provider spend cap remains as a separate conservative ceiling. Migration 0029 adds a calendar-month USD cap and a modality-wide maximum concurrent reservation count. A PostgreSQL transaction-scoped advisory lock serializes reservation admission for an owner/project/modality so concurrent requests cannot race past the aggregate caps.

The new guard is opt-in in the Neon staging runtime. The operator must supply `workflowProductionPolicyResolver` backed by the existing authenticated production-policy registry and enable `NEON_WORKFLOW_REQUIRE_PRODUCTION_POLICY=true` for the isolated staging worker. Without the resolver, the runtime refuses mandatory-policy startup. No production policy is inferred from browser input.

## Scope and limitations

- The guard applies to the Neon durable workflow quote/reservation path when explicitly enabled.
- Standalone legacy generation paths are not automatically opted into this policy bridge by this batch.
- Image and audio policy enforcement is available at the shared workflow financial reservation layer, but their provider worker adapters and production readiness must be independently validated before dispatch.
- This migration is source-controlled only. It has not been applied to Neon or production.
- No paid infrastructure, provider credentials, production migration, deployment, or merge was performed.

## Verification

- `verify:production-budget-governance`
- `verify:neon-postgres`
- `verify:batch:06`
- Typecheck and production build

CI results are authoritative; a green local/unit test does not substitute for a passing GitHub workflow.
