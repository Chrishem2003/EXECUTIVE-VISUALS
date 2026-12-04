# Clean PostgreSQL staging database — 2026-11-30

## Decision

The platform owner approved proceeding with a clean, empty staging database instead of blocking engineering on recovery of the original ephemeral SQLite source.

This is a fresh-install path, not a recovery or data migration. No historical SQLite rows are claimed to have been recovered or imported.

## Resource identity

- Neon organization: Chrishem (Free plan)
- Neon project: `Executive-Visuals-Staging-Isolated`
- Project ID: `hidden-boat-85273783`
- Canonical staging branch: `staging`
- Branch ID: `br-rapid-cherry-bemy096c`
- New empty database: `executive_visuals_clean`
- Database owner role: `executive_visuals_owner`
- New database ID: `1393057`

The pre-existing `executive_visuals` database remains untouched. The new database was created as a separate database on the existing isolated staging branch. It was inspected immediately after creation: the database tree contains only the default `public` schema and the application table/view listing returned zero rows.

The separate Neon project `Executive-Visuals Pro`, including its `production` branch, was not modified. Render production and the canonical staging web service were not modified.

## Isolation and cost

The existing Neon project is on the Free plan, with 0.25 CU minimum/maximum compute configured and scale-to-zero enabled. No paid resource or upgrade was requested or created. Neon Free currently has finite monthly compute/network allowances and 1 GB storage per project; monitor usage before acceptance.

## Fresh-install rules

1. Do not import the unverified SQLite source.
2. Do not copy tables, rows, or migration history from the pre-existing `executive_visuals` database.
3. Apply the repository's reviewed Neon schema migrations to `executive_visuals_clean` in version order, including the latest lease-fenced settlement and workflow-state migrations after their code review.
4. Apply migrations using the repository's migration runner or a verified PostgreSQL-compatible runner. Do not split SQL function bodies on semicolons.
5. Record the exact migration version/checksum ledger and verify expected tables, functions, indexes, grants, and RLS/security policies.
6. Seed only explicitly approved non-customer reference/configuration data. Do not seed customer accounts, credit balances, billing events, jobs, media, or historical usage.
7. Point only the canonical staging application at this new database after all migration and route/worker compatibility tests pass. Do not change production credentials or environment variables.
8. Verify private storage separately; the existing private bucket is not evidence of an end-to-end upload/download or tenant-isolation pass.
9. Keep the original `executive_visuals` database as a preserved, isolated reference until the owner explicitly approves its disposition. Do not rename or delete it as part of this work.

## Activation gate

The new database is currently a clean, empty database. It is NOT yet application-ready and must not be wired into the live staging service until:
- all schema migrations apply cleanly from an empty database;
- the application repositories and workflow executor use PostgreSQL end-to-end;
- API routes and the actual worker share one durable queue/run identity;
- lease fencing, approvals, cancellation, retries, recovery, cost/credit settlement and private asset publication pass end-to-end tests;
- tenant-isolation and restore/backup acceptance tests pass.

## Safety record

This work created one additional database in the already-existing isolated Neon staging project and one source-only Git branch for implementation. No SQL migration was applied to the new database in this step. No production database, Render service, environment variable, secret, deployment, billing provider, or paid resource was changed.
