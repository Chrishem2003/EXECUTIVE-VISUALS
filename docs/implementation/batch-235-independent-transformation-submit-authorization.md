# Batch 235 — independently authorize provider submission

## Defect

The transformation runtime already derived separate `authorizeJob` and `authorizeSubmit` callbacks from the canonical provider registry, but then collapsed them into one operation-dispatch wrapper before constructing the worker. The worker itself could not require or verify the independent submit boundary. A future composition could accidentally pass the same authorization callback for both contracts without the worker detecting the collapse.

## Changes

- Make `authorizeSubmit` an explicit required transformation-worker dependency.
- Reject composition when the job and provider-submit callbacks are the same function.
- Before a provider submission, require both the general owner/project job authorization and the independent provider-submit authorization to approve the exact owner, project, job, adapter and submit operation.
- Pass the two runtime-owned callbacks directly to the worker rather than hiding the submit policy inside a wrapper.
- Add regressions for successful independent authorization, submit-only denial (zero provider calls), and callback-identity collapse.

## Safety

This is a source and test hardening change. It does not enable any worker or remote-execution gate, make provider requests, write to hosted storage/databases, apply migrations, change secrets, alter billing, deploy, restart services, merge, or modify production. All existing staging and production resources remain untouched.
