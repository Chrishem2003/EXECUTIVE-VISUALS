# Batch 234 — fail closed on private temporary-media cleanup failures

## Finding

Aleph 2.0 visual QA and the shared Runway source resolver wrote private customer media into unique temporary directories, but their `finally` blocks swallowed every filesystem removal error. A failed cleanup could leave source video, audio references or generated output bytes on worker disk while the job continued or reported only its original media-processing result.

## Implementation

- Add one shared `withPrivateMediaTempDirectory` boundary for source video probes, reference-audio probes and Aleph 2.0 output QA.
- Make cleanup part of the operation's success contract: the helper returns the media result only after recursive removal succeeds.
- Retry transient filesystem removal errors using Node's bounded `rm` retry options.
- On unresolved cleanup, throw `VIDEO_PRIVATE_TEMP_CLEANUP_FAILED` with a non-retryable flag and a path-free receipt containing a SHA-256 directory fingerprint, cleanup outcome, cleanup error code and original processing error code.
- Preserve the original media/QA error as the cleanup error's cause and `primaryError`; cleanup failure remains the top-level status so the worker cannot silently retry or continue.
- Persist the path-free cleanup fingerprint and bounded filesystem/primary error codes in the durable worker quarantine message for operator reconciliation.
- Add the cleanup failure to the transformation worker's quarantine classification. The existing cloud video worker already quarantines failed jobs rather than treating them as safe retries.
- Inject filesystem functions and temp root at composition boundaries so the failure path can be tested without touching hosted storage or customer resources.

## Regression coverage

- Shared helper: successful cleanup, original processing error preservation, cleanup failure after success, and path-free receipt.
- Runway source resolver: source probe cleanup failure is surfaced.
- Aleph 2.0 dependency factory: output QA cleanup failure is surfaced.
- Neon transformation worker: cleanup failure is quarantined, not deferred/retried, published or settled.

## Safety

No hosted storage writes/deletes, provider calls, customer-credit changes, migrations, deployments, staging acceptance, production changes or infrastructure changes. The new failure code stops execution and preserves the existing default-off provider gates.
