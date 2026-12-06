# Batch 363 — Series Producer UI persistence wiring

## Customer capability

When the existing isolated PostgreSQL pilot is explicitly enabled by the server, Series Producer now saves its active plan through the authenticated PostgreSQL series API instead of writing the plan to the legacy cloud-project settings payload.

## Implementation

- The Series Producer save action detects the server-reported PostgreSQL pilot flag.
- It uses the selected PostgreSQL project, creating a dedicated project only when no pilot project is selected.
- It reads the current workspace revision and saves the active series through the new GET/PUT series endpoint using optimistic revision control.
- It persists the active series selection alongside the series plan.
- On workspace load, saved PostgreSQL series plans are restored into the Series Producer UI, including when cloud media is unavailable.
- The Series Producer view identifies when PostgreSQL persistence is enabled and displays the last save result.
- When the PostgreSQL pilot is active, episode timeline creation is explicitly held at the boundary: it does not send a PostgreSQL project ID to the unrelated legacy cloud timeline endpoint.

## Verification and boundaries

- Typecheck and production build cover the UI changes.
- Series API tests verify active-series persistence and preservation of unrelated workspace content.
- Existing PostgreSQL integration tests cover tenant RLS, viewer read-only access, compare-and-swap conflicts and pool-restart durability.
- The PostgreSQL feature flag remains off by default. With it off, the existing legacy save path remains unchanged.
- This batch does not claim timeline storage, media ingestion, or a production database cutover. Those need their own PostgreSQL adapters and staging acceptance.
