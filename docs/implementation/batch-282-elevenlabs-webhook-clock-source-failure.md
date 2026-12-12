# Batch 282 — normalize webhook clock-source failures

The Batch 277 verifier now rejects invalid timestamp values. This follow-up closes the adjacent receiver boundary: if the injected trusted clock provider throws before returning a timestamp, the receiver now responds with HTTP 503 and a stable `ELEVENLABS_WEBHOOK_CLOCK_INVALID` code. It does not classify an infrastructure clock failure as a malformed client signature.

A regression test confirms the durable webhook inbox is not called when the clock provider throws.

Source, tests and docs only. No webhook deliveries, provider calls, database writes, migrations, credentials, deployments or production changes.
