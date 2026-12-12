# Batch 292 — bounded Runway output URL recovery

## Finding

Runway documents that successful task output URLs are ephemeral and expire 24–48 hours after retrieval. The video worker polls the same persisted provider task on a later lease, but an output URL can still expire between task status retrieval and private-object download. The private ingestion path previously treated HTTP 401/403/404 as generic download failures and the job was held for review.

## Change

- Classify HTTP 401/403/404 from provider output downloads as `VIDEO_OUTPUT_URL_EXPIRED`.
- For Runway only, refresh the status receipt for the same persisted task under the current lease.
- Require the refreshed receipt to remain `succeeded`, retain the exact task ID and expose a changed, bounded output URL collection.
- Retry private ingestion exactly once. Do not repeat provider submission, provider-cost reconciliation or customer-credit settlement.
- Fail closed when refresh fails, task identity changes, URLs are not refreshed or the second ingestion attempt fails.

## Verification

Regression coverage includes successful same-task URL refresh, changed task identity rejection, and the one-refresh/one-retry bound. Exact-head CI remains the release gate; this code change does not prove live provider or storage acceptance.

## Safety

Feature-branch source, tests and docs only. No provider API calls, private object writes, database migrations, billing mutations, deployments, paid infrastructure, production changes or historical data operations.