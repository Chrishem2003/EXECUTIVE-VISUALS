# Batch 220 — exact Neon staging project and branch identity

## Read-only infrastructure discovery (2026-12-02)

Two Neon projects are connected to the account. They must not be treated as interchangeable.

### Approved isolated staging project

- Project: `Executive-Visuals-Staging-Isolated`
- Project ID: `hidden-boat-85273783`
- Branch: `staging` (default branch)
- Branch ID: `br-rapid-cherry-bemy096c`
- PostgreSQL endpoint: `ep-floral-bird-bew4kq75`
- Database: `executive_visuals`
- PostgreSQL: 18
- Region: AWS US East 2
- History retention: 21,600 seconds (6 hours)
- Neon Object Storage: enabled
- Bucket: `executive-visuals-media` (`private`)

This is the only project/branch/endpoint tuple approved by the code for the isolated staging worker.

### Separate production-capable project — do not use for staging workers

- Project: `Executive-Visuals Pro`
- Project ID: `dawn-credit-96457353`
- Default branch: `production`
- Production branch protection: **not enabled** in the read-only inspection.
- Other branches include `staging-base` and `executive-visuals-staging`.
- `staging-base` currently has no Object Storage buckets.
- `executive-visuals-staging` has a private media bucket but no compute endpoint was listed.

The name `executive-visuals-staging` is therefore ambiguous and is not accepted as a staging identity. No production endpoint, database rows, object listing, credentials or production media were read or changed.

## Code changes

`server/neon-staging-identity.mjs` now defines an explicit approved identity tuple and rejects any other project, branch, endpoint, database or branch label when endpoint binding is required.

Strict identity is required:
- Before the dedicated worker constructs provider adapters.
- Before the authenticated application dispatch composes its runtime.
- In the Render worker deployment preflight.
- In the normal Neon runtime when it creates its own PostgreSQL pool.

The worker must also use the separate `executive_visuals_worker_login` role and the pooled endpoint. The API dispatch uses `executive_visuals_api_login`.

The alias `executive-visuals-staging` is rejected. The accepted branch name is exactly `staging`, paired with the allowlisted project, branch and endpoint IDs.

## Acceptance coverage

- Valid isolated staging tuple accepted.
- Wrong project ID rejected, including the separate production-capable Neon project.
- Wrong branch ID rejected.
- Wrong endpoint/database/role rejected.
- Production-looking branch alias rejected.
- Worker process refuses the wrong project before provider adapters are created.
- Application dispatch refuses the wrong project before runtime creation.
- Render preflight refuses the wrong project even when the worker URL appears valid.

Run:

```sh
npm run verify:neon-staging-identity
```

## Explicitly not performed

- No operation was run against the `production` branch.
- No production branch protection setting was changed.
- No staging or production branches were created, reset, deleted or migrated.
- No connection string, password, access key or secret was retrieved.
- No paid infrastructure, deployment or remote provider execution was enabled.

The production branch protection gap remains an owner-reviewed production-hardening item. Do not migrate production or enable paid customer traffic until the production branch is protected, the production database identity is independently verified, and backup/restore evidence is approved.
