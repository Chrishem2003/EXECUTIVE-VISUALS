# Batch 204 — Operator-controlled provider submission recovery

## Problem

A provider submission can be accepted remotely while the worker loses its connection before it persists the provider task ID. The local SDK wait can also time out or be aborted without canceling the remote generation. The job is therefore ambiguous, not failed.

Runway's task API confirms that task cancellation is a separate DELETE operation. A task observed as RUNNING at cancellation time is not refunded, and the task can advance concurrently. A successful cancellation response is not proof of a refund or proof that generation stopped.

## Operator review model

Migration `0024_submission_operator_review.sql` introduces an append-only review workflow for two evidence-backed determinations:

- `provider_task_found`: operator evidence identifies the exact provider task ID associated with the ambiguous submission.
- `provider_absence_confirmed`: operator evidence establishes that the provider did not accept/create a task for the exact submission window.

Each review captures the receipt, job and task scope, provider, decision, evidence type/reference/SHA-256, rationale, and opening operator. A second, distinct operator must approve or reject with their own evidence reference, digest and rationale. One operator cannot approve their own case. A pending case is unique per receipt.

The event log is append-only. Review identity/evidence fields cannot be edited, and terminal decisions cannot be changed. Provider task ID collisions are rechecked under a transaction-scoped advisory lock both when the case is opened and when it is approved.

## Runtime boundary

`server/neon-video-transformation-operator-review-repository.mjs` exposes `openReview`, `decideReview`, and `listReviews`. Every operation calls the injected `authorizeOperator` policy with the authenticated actor ID and requested action before any database access. Production composition must bind this callback to the application's existing trusted admin/owner authorization service; do not accept an actor ID supplied only by an untrusted client.

The database grants review RPC execution to `executive_visuals_api_login`, not the worker role or PUBLIC. The application-level authorization callback is therefore a required security boundary and must be wired in the admin API composition before exposing these methods to a route.

## Deliberate non-actions

This batch records and approves evidence; it does **not** automatically:
- resubmit a provider generation,
- mutate the immutable submission receipt,
- attach a discovered provider task to the worker task,
- release customer credits,
- cancel/delete a provider task,
- settle a provider charge,
- or mark a transformation failed/succeeded.

An approved `provider_absence_confirmed` review is not by itself evidence of zero provider cost and is not a customer-credit release authorization. Those are separate actions requiring authoritative provider evidence and dedicated audited workflows. An approved `provider_task_found` review is not yet wired to worker polling; the next batch must implement a guarded reconciliation action that attaches the exact task ID without issuing another POST.

## Validation

The transformation suite includes repository authorization tests and migration contract tests for two-person approval, append-only evidence, restricted database grants, and the absence of provider receipt mutation or credit-release side effects.

## References

- Runway API task management: https://docs.dev.runwayml.com/api/
- Runway SDK polling and cancellation behavior: https://docs.dev.runwayml.com/api-details/sdks/
- Runway production launch checklist: https://docs.dev.runwayml.com/guides/go-live/
