# Batch 568 — terminate bounded-stream test readers correctly

## Finding

The first Batch 567 CI run exposed a test-fixture defect: two one-chunk readable-stream mocks set their completion flag only in `releaseLock()`. The production reader correctly waits for `done: true` before releasing the lock, so those mocks returned the same chunk indefinitely and caused the product-verification process to exhaust its Node heap.

This was a test harness defect, not evidence of a production download allocation.

## Fix

- Set each fixture's completion flag when its single chunk is emitted.
- Return `done: true` on the next read.
- Preserve explicit `releaseLock()` behavior.
- Keep the no-`arrayBuffer()` assertion intact.

## Verification target

Rerun exact-head CI for Batch 568. Confirm the bounded-stream regression, Batch 178 provider tests, and the broader quality matrix complete without fixture loops or memory exhaustion.

## Safety

Test and documentation changes only. No provider calls, provider spend, private storage writes, migrations, staging mutations, deployment, production change, merge or deletion.
