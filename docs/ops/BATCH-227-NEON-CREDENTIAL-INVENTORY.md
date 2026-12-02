# Batch 227 — Neon credential inventory and rotation guard

## Purpose

This batch introduces a read-only, machine-verifiable inventory for Neon scoped credentials. It identifies over-broad lifecycle patterns without printing secrets or automatically revoking credentials.

## Exact inventory boundary

Only these two already-existing branch identities are accepted:

- Staging: project `hidden-boat-85273783`, branch `br-rapid-cherry-bemy096c`
- Production: project `dawn-credit-96457353`, branch `br-mute-thunder-befc5kjf`

The validator rejects any other project or branch. It requires both inventories so staging and production cannot be accidentally conflated.

## Live read-only discovery — 2026-12-02

A metadata-only Neon credential listing showed:

- Staging: 12 credential records, 9 active and 3 revoked.
- Staging active credentials: 2 have no expiration; 6 have never been used; multiple credentials share the same permission set.
- Production: 2 active default credentials, both without expiration and with no recorded use.
- The staging private bucket exists and currently lists no objects.
- No credential secret values were retrieved or included in this report.

These findings do not establish whether an apparently unused credential is referenced by a dormant service, deployment environment, scheduled workflow, or recovery procedure. Therefore **no credential was revoked, rotated, or modified**.\n\nA separate read-only Render inspection confirmed that the production web service `EXECUTIVE-VISUALS` currently has `autoDeploy=yes` with commit-triggered deployment from `main`, while the separate staging service has `autoDeploy=no`. The application-level manual deployment gate does not override this external Render setting. This is a P0 release blocker; change it through a controlled Render configuration operation and verify the resulting setting before any production-bound merge.

## Validator contract

The sanitized inventory format contains only:

- Exact project and branch IDs
- Credential display names
- Allowed permission scopes
- Created, expiration, last-used, and revoked timestamps

It must not contain API tokens, opaque token IDs, S3 secret keys, access keys, database connection strings, authorization headers, signed URLs, or secret-like values in ordinary metadata fields.

The validator reports:

- Active and revoked counts
- Expired-but-not-revoked credentials
- Active credentials without expiry
- Active credentials with no recorded use
- Active storage-write credentials
- Groups with overlapping permission sets

Overlapping permission sets are review signals, not proof of redundancy. Separate API, worker, CI, and operator identities may legitimately need distinct credentials.

## Required operator workflow

1. Export credential metadata only from the exact staging and production branches.
2. Sanitize the export; do not export secret values or opaque API token values.
3. Save it as a local JSON file outside the repository.
4. Run `npm run verify:neon-credential-inventory`.
5. Map each credential to Render services, GitHub environment secrets, local operator tooling, and recovery workflows.
6. Select one canonical identity per consumer and verify its last-used evidence.
7. Rotate or revoke only after the consumer has been migrated and a rollback path is confirmed.

This validator does not call Neon, change branch protection, create credentials, rotate credentials, revoke credentials, or alter application configuration.

## Validation

```sh
npm run verify:neon-credential-inventory
node scripts/validate-neon-credential-inventory.mjs ./sanitized-neon-credential-inventory.json
```

A passing validator means the inventory is structurally valid and findings are summarized. It does not mean the credentials are safe, correctly deployed, or ready for production.
