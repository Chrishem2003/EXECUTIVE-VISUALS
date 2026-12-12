# Neon video-transformation migration rebase

The historical Aleph 2.0 transformation stack used migration versions 0019–0022. Those version numbers are already occupied on the current integration lineage by workflow financial settlement, budget approval, asset upload and cleanup migrations.

To avoid overwriting or reusing migration identities, the transformation schema is rebased as follows:

| Historical feature migration | Current integration migration |
|---|---|
| 0019 durable video transformations | 0031 durable video transformations |
| 0020 transformation keyframes/API lifecycle | 0032 transformation keyframes/API lifecycle |
| 0021 provider submission evidence | 0033 provider submission evidence |
| 0022 provider submission timestamp | 0034 provider submission timestamp |

The SQL bodies are preserved; only their migration identities are moved after the current integration head's 0030 migration. The PostgreSQL CI workflow applies the full ordered set to disposable PostgreSQL 17 and 18 databases and then runs the transformation verification SQL.

## Operational boundary

- This is a source-control migration rebase, not a database migration execution.
- No production or canonical staging database has been changed.
- The live Neon migration ledger must be inspected and reconciled against the complete 0001–0034 ordered set before any staging migration.
- Do not apply 0031–0034 alone to a database whose earlier workflow migrations are missing.
- Do not enable `NEON_VIDEO_TRANSFORMATION_WORKER_ENABLED`, `RUNWAY_ALEPH2_ENABLED`, or remote provider gates until the isolated staging migration, private-storage, billing, authorization and recovery acceptance checks pass.
- Provider task billing requires the provider-accepted submission timestamp and exact task-level usage evidence. Missing evidence must block settlement; local timestamps are not a substitute.
- The worker composes over the existing Neon pool, durable queue, private storage, workflow asset registry and financial ledger. It must not create a second database, wallet, asset repository or Render worker service.

The CI workflow is permitted to create disposable PostgreSQL roles and apply these migrations inside its ephemeral test database only.
