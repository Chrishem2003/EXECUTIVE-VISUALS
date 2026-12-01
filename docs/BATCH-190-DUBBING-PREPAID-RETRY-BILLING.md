# Batch 190 — Dubbing v2 prepaid first-language retry and billing lifecycle

## Provider billing facts

ElevenLabs documents that:
- Dubbing API billing is per source minute and target language.
- Creating a Dubbing v2 project charges one language up front.
- The first language target consumes that prepaid amount.
- Additional language targets are charged separately when queued.
- A project preparation failure refunds the project-creation charge.
- A first-language generation failure does not remove the prepayment; retrying that language on the same project uses the existing prepayment.
- An additional-language generation failure is refunded.

Source: ElevenLabs Dubbing cost FAQ, Dubbing API quickstart and Create Project reference.

## Delivered

### Correct failure accounting

The completion adapter now distinguishes:
- **Project preparation failure:** release the first-language reservation because the provider refunds the project creation charge.
- **First-language generation failure:** retain the reservation and return `failed_retry_available`; do not refund customer credits or settle a second time.
- **Additional-language generation failure:** release that language's separate reservation.
- **Successful initial or retried first language:** settle against the original `dubbing.create` reservation and original rate-card version.

This prevents refunding customer credits while ElevenLabs retains the first-language prepayment.

### Same-project prepaid retry

Added `retryDubbingLanguage`:
- Only retries the original target language on the original owner/project-authorized Dubbing project.
- Requires the provider project to remain `ready`.
- Reuses the original quote and reservation; no new customer credit or provider budget reservation is created.
- Requires the original rate-card version to remain available.
- Rejects a different language, cross-project source, concurrent retry, completed retry, or more than 20 retry attempts.
- Requires a stable idempotency key.
- Records the parent request hash and retry attempt for audit.
- Additional retry submissions are independently journaled, then linked to the provider's new language ID.

### Durable submission failure handling

Added `markDubbingSubmissionFailure`:
- Definitive pre-provider failures become `failed`.
- Ambiguous network outcomes or provider-created-but-unpersisted tasks become `reconciliation_required`.
- Existing durable submissions are not overwritten when an idempotent duplicate is detected.
- A duplicate submission never releases the reservation belonging to the existing request.

### Neon migration 0019

- Allows the persisted `dubbing.language.create`, `dubbing.language.regenerate` and `dubbing.language.retry` operations.
- Adds a self-referenced parent request hash for prepaid retry lineage.
- Bounds retry attempts to 1–20.
- Prevents duplicate retry attempt numbers.
- Adds a project lookup index and retry-state query support.
- Preserves existing FORCE RLS and grants without changing provider activation.

## Verification

```sh
node --test server/tests/elevenlabs-audio-adapter.test.mjs
node --test server/tests/neon-batch178-repositories.test.mjs
node --test server/tests/neon-dubbing-prepaid-retry-migration.test.mjs
npm run verify:neon-dubbing-worker
npm run typecheck
npm run build
```

## Safety and remaining financial work

- No live provider calls or paid jobs are made by tests.
- Migration 0019 is source-controlled only and has not been applied.
- No production or staging deployment is performed.
- The retry reuses the original reservation ID; no new reservation is created.
- The standard Neon composition still requires the separately governed audio financial approval/reservation/settlement callbacks. Batch 191 will implement the durable audio-specific financial ledger and quote/approval boundary rather than provide a permissive fallback.
