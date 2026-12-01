# Batch 205 — Runway cancellation and reconciliation semantics

## Verified provider contract

The Runway Dev API documents:

- `GET /v1/tasks/{id}` for retrieving a task. Consumers should not expect status updates more frequently than once every five seconds.
- `DELETE /v1/tasks/{id}` for cancellation/deletion. A 404 after cancellation/deletion is safe to ignore for idempotency.
- Refund eligibility is based on the task status observed by Runway during the DELETE request. If the server observes `RUNNING`, cancellation does not refund credits. The task may advance concurrently.
- A successful cancellation response does not guarantee that generation stopped and does not prove a refund. A previous GET showing PENDING or THROTTLED is not a refund guarantee. Deleting a completed task does not refund its charge.
- Request tags can be used to filter/group `POST /v1/organization/usage` reports. That endpoint reports API-project credits by model/day for up to 90 days; usage updates hourly. It is not a real-time per-task-ID lookup.

Sources:
- https://docs.dev.runwayml.com/api/
- https://docs.dev.runwayml.com/api-details/sdks/
- https://docs.dev.runwayml.com/usage/request-tags/

## Implementation

`server/runway-cloud-video-adapter.mjs` now exposes `minimumPollIntervalMs: 5000`. The shared transformation executor honors the provider-specific minimum even if its global poll interval is configured lower. Other providers retain their configured interval.

The Runway adapter's `cancel(providerTaskId)` now:
- validates the provider task UUID,
- sends the documented DELETE request with the pinned API version,
- treats a provider 404 as idempotent absence,
- returns a structured receipt distinguishing accepted cancellation from already-absent task,
- always reports `refundStatus: "unknown"` and `generationStopConfirmed: false`.

A successful DELETE is therefore recorded as a cancellation request accepted by the API, not as proof of stopped execution or a credit refund. A 404 is recorded as already absent, not as evidence of zero cost.

## Explicit non-actions

This batch does not:
- issue a replacement generation,
- release customer credits,
- write a zero-cost settlement,
- assume cancellation succeeded at the execution layer,
- infer per-task cost from daily aggregate usage,
- or turn provider 404 into a successful generation failure.

Existing task-level final-cost evidence remains mandatory before financial settlement.

## Tests

- DELETE 204 returns accepted cancellation with refund/stop status unknown.
- DELETE 404 is idempotent and still leaves refund status unknown.
- Runway adapter advertises the documented five-second poll minimum.
- The shared executor enforces provider-specific polling minimums.
