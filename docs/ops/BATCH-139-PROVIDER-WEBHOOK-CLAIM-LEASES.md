# Batch 139 — payment webhook claim leases

Provider webhook delivery is at-least-once. A process can terminate after marking an event as processing, and providers can retry the same event while the first attempt is still active. Without an atomic claim, duplicate deliveries could continue through the settlement path.

## Change
- Adds `processing_started_at` and bounded `attempt_count` to the provider event ledger.
- Adds a SECURITY DEFINER RPC that locks the event row and atomically claims it.
- Active claims are held for five minutes by default; the RPC permits 30–900 seconds.
- Expired claims and previously failed events can be reclaimed.
- Processed, ignored and needs-review events are immutable duplicates.
- Event ID reuse with a different payload hash is rejected.
- Unverified events cannot be claimed.
- Only service_role can execute the claim RPC.
- The application claims before any provider settlement or subscription mutation.

## Recovery and limits
This serializes each event and recovers abandoned claims on redelivery. Provider retries remain the recovery trigger. A scheduled reconciliation process is still needed to find events that never get redelivered. This is not a substitute for a durable independent webhook worker.

## Validation
The disposable PostgreSQL 16 CI fixture verifies first claim, active-lease duplicate suppression, expired lease recovery, previously failed event recovery, processed/ignored/needs-review terminal states, payload-hash conflict and rejection of unverified events. The calls in the SQL acceptance are sequential; this verifies lease-state semantics, not true parallel-session contention. It does not connect to Supabase, Neon, Render or production.

No staging or production migration is applied by this follow-up.
