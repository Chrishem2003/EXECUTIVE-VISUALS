# Batch 248 — verify FAL status response task identity

## Problem

FAL's queue status contract includes the request ID in each status response. The async client previously trusted the request ID embedded in its persisted task descriptor and ignored the response's own `request_id`. A malformed, misrouted or inconsistent status response could therefore be interpreted as lifecycle data for the wrong request.

## Change

The FAL async client now requires every status response to echo the exact persisted request ID before it returns queue state. Missing or mismatched IDs fail closed with `VIDEO_GATEWAY_TASK_ID_MISMATCH`.

This check runs inside the provider client, before the higher-level adapter maps `IN_QUEUE`, `IN_PROGRESS` or `COMPLETED` into executor receipts. The existing task descriptor continues to bind provider, model and all status/result/cancel URLs to the original submission.

## Regression coverage

- Reject a status response carrying another request ID.
- Reject a status response that omits its request ID.
- Accept the exact ID and preserve queue state and position.

## Safety

Source, tests and documentation only. No provider API requests, paid generations, credentials, database writes, migrations, deployments, production changes, merges or deletions were performed.
