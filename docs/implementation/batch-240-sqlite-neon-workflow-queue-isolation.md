# Batch 240 — isolate the legacy SQLite queue from durable Neon workflows

## Change

When `NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED=true`, the API process's local SQLite worker excludes only `workflow.execute` from both expired-lease recovery and queued-job claims. Other local media jobs remain eligible.

The queue exclusion is parameterized, validates its input, rejects malformed job-type entries, and preserves the existing function signatures for callers that do not opt into exclusions.

## Verification

`npm run verify:queue` now exercises the Neon-mode behavior:
- an expired SQLite workflow lease remains untouched;
- a queued SQLite workflow job remains queued;
- an ordinary `media.probe` job is still claimable;
- invalid exclusion values fail closed.

Exact-head CI and the repository's queue verification workflow remain required before this batch is considered complete.

## Scope and safety

Source, tests and documentation only. No database migration, secret or environment mutation, service change, production action, paid resource, deployment, merge or deletion. This is a compatibility boundary, not the PostgreSQL cutover or live staging acceptance.
