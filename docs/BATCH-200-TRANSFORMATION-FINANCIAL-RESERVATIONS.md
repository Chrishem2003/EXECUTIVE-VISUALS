# Batch 200 — Transformation financial reservations and Aleph 2.0 pricing correction

## Scope

This batch closes the missing pre-execution customer-credit reservation boundary for durable Neon `video.transform` jobs.

## Financial lifecycle

- Adds a Neon-only, tenant-scoped `video_transformation_credit_reservations` table.
- Adds a worker-only atomic reservation RPC that verifies the current queue lease, owner, project, job type, exact approved plan, active credit account and available customer-credit balance.
- Serializes customer reservations through the credit-account row lock.
- Records the reservation as an append-only credit-ledger debit with a deterministic idempotency key.
- Adds an idempotent settlement RPC that requires a succeeded transformation task and matching provider, model, provider task ID, currency and authoritative usage evidence.
- Adds a release RPC that accepts only explicit verified-no-submission evidence. Provider submission uncertainty, failed polling, or ambiguous provider state does not release reserved credits.
- Exposes the reservation, settlement and release operations through the Neon financial repository and grants the RPCs only to the dedicated worker role.
- Updates the transformation worker to reserve credits before invoking the provider, settle against the verified actual cost after private publication and QA, and retain reservations through uncertain/retryable states.
- Wires the runtime to the same configured integer-micro USD-to-customer-credit quote policy used by existing Neon generation controls.

## Pricing correction

The previous Aleph 2.0 helper included a 10-bit Rec.709 surcharge that was not supported by the official Edit Studio pricing reference. This batch removes that unsupported tier and any invented dimension-based pricing.

Official Edit Studio rates:
- Base: 28 credits per second, 56-credit minimum.
- MP4: base rate.
- ProRes: +5 credits per second.
- PNG sequence: +5 credits per second.

ProRes and PNG sequence availability is plan-gated (Max, Unlimited Legacy and Enterprise) and currently documented for Edit Studio. This is not a claim that these formats are available through every Runway Dev API path. The app must not expose these options unless the connected execution path and customer entitlement are verified.

## Validation

- Worker tests verify reservation occurs before provider submission and insufficient credits stop execution.
- Neon financial repository tests cover reserve, settle and release RPC contracts.
- PostgreSQL verification SQL checks direct-table denial, worker-only RPC grants and pinned search paths.
- Customer-credit policy tests permit a verified zero-net refund to settle at zero credits.
- Aleph pricing tests cover the published base/minimum and documented output surcharges and reject unsupported pricing tiers.

## Operational boundaries

- Migration 0021 is source-controlled only; it has not been applied to Neon.
- No production database, production deployment, paid infrastructure, customer credit account or provider generation was modified.
- The worker remains opt-in behind isolated staging and remote-execution gates.
- Real Neon staging integration, storage round-trip, restore exercise, dedicated worker deployment and alert delivery remain separate release validations.
