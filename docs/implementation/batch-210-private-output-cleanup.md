# Batch 210 — fenced private-output cleanup

## Scope

This batch closes the private-output cleanup authorization gap in the governed Neon video-transformation worker and repairs the two Aleph 2.0 QA fixture regressions discovered by exact-head Quality CI on Batch 209.

## Cleanup contract

- Cleanup is a distinct owner/project authorization operation: `discard_unpublished_private_output`.
- The worker asserts the active queue lease before cleanup and again after the cleanup repository returns.
- A cleanup result is accepted only when it confirms both object deletion and storage removal, or when it confirms a durable cleanup-outbox receipt with `cleanupPending: true`.
- Missing, ambiguous, or unauthorized cleanup receipts fail closed with `VIDEO_TRANSFORM_OUTPUT_CLEANUP_FAILED`.
- Unconfirmed cleanup is quarantined; it cannot be reported as a successful transformation.

## Regression coverage

- QA failure invokes the real private-output cleanup through the authorized worker wrapper.
- Missing cleanup receipts quarantine the job and prevent successful finalization.
- The Aleph QA evidence fixture captures its call log.
- Unknown source audio metadata is represented as unknown in the source metadata fixture, and therefore cannot silently pass audio-preservation QA.

## Verification

Run the exact-head GitHub Actions workflows and the targeted Node suites before treating this batch as accepted. No hosted staging acceptance is implied by CI.

## Safety

Feature-branch code and tests only. No provider requests, live database/storage writes, migrations, secrets changes, billing mutations, paid infrastructure, Render configuration changes, deployments, restarts, production changes, merges or deletions.
