# Batch 380 — worker timer adapter validation and quality-gate repair

## Finding
The Batch 379 quality workflow failed in three product-verification shards on the same regression test: `worker supervisor rejects invalid timer adapters`. Inspection of the job logs showed the test expected invalid injected timer adapters to be rejected, but the supervisor constructor did not validate those adapters.

## Fix
The cloud worker supervisor now validates both injected timer functions at construction time and rejects non-function adapters with a stable, actionable error. Native timer defaults remain unchanged for normal production use.

## Verification
The failing test already covers both invalid `setIntervalImpl` and `clearIntervalImpl`. It runs in the focused cloud-worker-process suite and in product verification shards 03, 08 and 10.

Run:
```sh
node --test server/tests/cloud-worker-process.test.mjs
```

The exact-head CI on this repair PR is the release evidence. Do not treat the repair as complete until the formerly failing shards and the full quality workflow pass.

## Safety
No production services, databases, migrations, billing, credits, storage or external provider calls are changed. The change only validates injected in-process timer adapters.
