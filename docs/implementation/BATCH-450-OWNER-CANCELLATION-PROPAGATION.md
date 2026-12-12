# Batch 450 — owner cancellation propagation for cloud video jobs

## Problem

The cloud queue already exposes a lease-scoped cancellation lookup and the job record carries `cancel_requested_at`, but the provider-aware cloud video worker did not propagate that signal into the executor. A customer could request cancellation while a video was processing without the active provider task being asked to stop.

## Implemented behavior

- The worker reads cancellation state from the claimed job and polls the queue using the current job ID, worker ID, and per-attempt lease token.
- Cancellation checks are performed after lease renewal and before execution; the callback is passed to the executor.
- The executor checks cancellation before preparing/submitting a paid provider request and again immediately before the durable submission transition.
- For an already accepted provider task, the executor calls the adapter's cancellation method when available, then reads provider status under the same lease.
- If the provider does not support cancellation, cancellation cannot be confirmed, the provider reports a canceled task without authoritative refund/cost evidence, or completion races with owner cancellation, the job is held for reconciliation. Cancellation is not treated as proof of a provider refund.
- A job canceled before provider submission is finalized as `cancelled` through the existing lease-fenced finish RPC.
- New focused tests cover pre-submit cancellation, provider cancellation with unresolved billing, worker event emission and safe finalization.

## Safety boundaries

This change does not submit provider requests, alter provider credentials, enable any provider, change credit balances, apply migrations, or deploy workers. It reuses the existing queue cancellation lookup and the existing durable submission ledger. Existing provider adapter behavior remains opt-in and must implement `cancel` to receive a cancellation request after submission.

## Acceptance

Run:
- `npm run verify:cloud-video-generation`
- `npm run verify:cloud-video-workers`
- Full quality/typecheck/build workflows.

Staging acceptance must separately verify a real owner cancellation before submission and during a provider task, with actual provider billing evidence. No provider should be enabled solely because these mock tests pass.
