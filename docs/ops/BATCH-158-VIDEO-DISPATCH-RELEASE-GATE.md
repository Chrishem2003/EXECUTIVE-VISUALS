# Batch 158 — Video approval worker release gate

## Problem found

The application selected Neon staging approval dispatch whenever the Neon application runtime was enabled, even when the separate provider worker had not been explicitly released. This could accept a paid generation approval into a queue that had no verified worker consuming it.

## Change

- Add a single dispatch-selection function.
- If Neon application dispatch is enabled, require `NEON_STAGING_WORKER_RELEASE_READY=true` before returning its submit adapter.
- If Neon is enabled but the worker release flag is false or absent, return no dispatch adapter. Do not silently route the approved request to a different cloud queue.
- Preserve the existing cloud dispatch path only when Neon staging dispatch is disabled.
- The existing route returns a clear 503 and creates no generation job when no dispatch path is released.

## Tests

`npm run test:video-approval-dispatch-selection`

Covers Neon ready, Neon not released, missing release flag, disabled Neon with cloud fallback, and no dispatch configured.

The test is part of the normal CI build.

## Operational meaning

Set `NEON_STAGING_WORKER_RELEASE_READY=true` only after the isolated staging worker has actually started and its database, private storage, provider adapters and financial controls have passed readiness. This variable is an operator release gate, not proof by itself.

## Scope

No credentials are read or changed. No provider requests are sent. No generation jobs are submitted. No Render service, production database, payment configuration or deployment is changed.
