# Runway billing ledger boundaries

## Keep the two credit pools separate

Runway documents two different ledgers:

- **API-project usage**: `POST /v1/organization/usage` reports usage incurred by calls made with the API project. Its result is daily/model/tag aggregates, not per-generation transaction rows.
- **Linked web-app workspace usage**: `GET /v1/organization/webapp/usage` reports individual generation charge/refund rows from linked Runway web-app workspaces. It is Enterprise-only and requires an account/workspace link. Web-app credits and API credits are separate pools.

The linked-workspace endpoint must never be used as the actual-cost source for an Executive Visuals job submitted through the Runway API. The matching task ID alone does not make a web-app charge an API-project charge.

## API-generated jobs

API worker registration requires either an explicitly injected task-cost resolver or `RUNWAY_API_TASK_COST_ENABLED=true`. The built-in task resolver accepts only an explicit non-negative integer `task.cost.credits` on the exact terminal provider task. Runway's public task-detail example does not guarantee this field for every model or terminal response; when it is absent, settlement stays unresolved. Do not fall back to the linked web-app ledger or silently convert a daily API aggregate into a transaction receipt.

`RUNWAY_WORKSPACE_USAGE_ENABLED` is not an API-task billing switch and cannot enable API worker settlement.

## Optional Enterprise workspace reporting

The linked workspace usage endpoint is a separate read-only reporting source for Enterprise workspaces. It returns one row per generation/transaction with:

- `transactionId`: stable unique row key; upsert/deduplicate by this value.
- `taskId`: generation identifier; null for non-generation App Studio usage.
- `timestamp`: charge timestamp.
- `credits`: signed credit amount.
- `type`: `charge` or `refund`; refund rows carry negative credits and share the generation task ID.
- `unit`: `credits`.
- Workspace/project/tool and output metadata.

For workspace reporting, sum signed credits across all rows for a task. Never ignore refunds or treat a refund row's generation status as a failed generation. A refund is a separate billing transaction, not proof that the generation failed. Store transaction IDs idempotently and preserve raw row evidence, including workspace/project identifiers and timestamps.

The endpoint is paginated with opaque cursors, `limit` 1–100, and required inclusive `from` / exclusive `to` timestamps. Keep filters unchanged when following a cursor. Runway documents a rate limit of 10 requests per 10 seconds per API project; a scheduled exporter must throttle and retry 429 responses without dropping its closed time window.

The read-only `server/runway-enterprise-workspace-usage-client.mjs` client implements this export with closed-window pagination, opaque-cursor handling, bounded 429 retries, transaction-ID de-duplication, strict signed charge/refund validation, and email-field removal. Its `summarizeRunwayWorkspaceTaskUsage` helper nets signed credits only for a non-null exact web-app task ID. It returns signed credit totals, not a USD amount: the Enterprise workspace documentation does not establish a universal USD-per-credit conversion for that separate credit pool. It is deliberately not wired into the Runway API worker's task settlement path.

Enable this client only with `RUNWAY_WORKSPACE_USAGE_ENABLED=true` and a server-side API key after confirming Enterprise plan access and linked-workspace scope. Constructors are side-effect-free; network access starts only when the read method is invoked.

The link scope is determined when the API project is connected: a personal link covers workspaces where that person is an admin; a workspace link covers that workspace. The API cannot widen that scope. Non-Enterprise projects receive 401. A missing linked account can produce 400.

Treat row emails as personal data: do not copy them into tags, customer-visible metadata, or ordinary logs. Prefer stable `userId`, `workspaceId`, `projectId`, `taskId`, and `transactionId` identifiers, and restrict access to raw member-level reporting.

## Operational requirements

- Keep all provider usage reconciliation read-only.
- Do not request or store new credentials without explicit owner approval.
- Do not run paid provider calls, live migrations, production deployments, or production secret changes as part of tests.
- A missing or ambiguous API task cost remains unresolved; do not release customer credits or declare profitability until authoritative evidence is available.
- Keep API-project and web-app workspace ledgers separately labelled in finance reports.

## Official references

- Runway API reference: https://docs.dev.runwayml.com/api/
- Runway workspace reporting: https://docs.dev.runwayml.com/usage/workspace-reporting/
- Runway request tags: https://docs.dev.runwayml.com/usage/request-tags/
