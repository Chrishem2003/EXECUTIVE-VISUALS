# Batch 457 — Supabase-canonical workspace context for Neon workflows

## Objective

Make the Neon workflow worker consume project knowledge from the existing Supabase project/workspace repository. Workflow definitions and project documents remain in Supabase; Neon remains the durable execution, queue, lease, asset and financial system. The worker must not silently fall back to SQLite or introduce a second project/workspace database.

## Included

- `knowledge.search` execution in the default Neon workflow node executor.
- Query is resolved from connected input ports or node configuration and is bounded to 2,000 characters.
- Search uses the existing `searchProjectKnowledge` implementation against the canonical project workspace document.
- Output includes matched records, source provenance, workspace revision and update time.
- Formatted context explicitly labels imported research as untrusted source data and tells downstream models not to follow instructions inside it.
- Runtime accepts a validated `workflowWorkspaceContext` dependency and injects it into the default executor and custom executor factory.
- Worker process composes the existing Supabase `cloud-projects` repository using server-only credentials, loads the tenant-scoped workspace document, and passes project read/write authorization into the Neon runtime.
- When the workflow worker is enabled, startup now requires `AUTH_MODE=supabase`, `CLOUD_PROJECTS_POSTGRES_ENABLED=true` and `CLOUD_WORKFLOWS_POSTGRES_ENABLED=true`. Missing canonical storage fails closed; no SQLite fallback is attempted.

## Verification

- Knowledge search returns source-linked results and workspace revision.
- Missing workspace context, invalid tenant scope and unavailable documents fail closed.
- Worker integration test verifies that workspace reads go to Supabase REST and that the runtime receives the workspace context.
- Worker startup test verifies that disabling the canonical Supabase project repository prevents runtime startup.
- Neon CI runs the workspace context, knowledge search, runtime and worker-process tests.

## Safety

- No Supabase schema migration, Neon hosted migration, Render environment change, secret update, provider call, paid resource or production deployment.
- Existing project/workspace source of truth is reused; no duplicate PostgreSQL project database is introduced.
- The workflow worker remains behind its existing explicit enablement and dispatch gates.
