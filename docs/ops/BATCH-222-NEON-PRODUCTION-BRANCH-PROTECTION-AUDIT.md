# Batch 222 — Neon production branch protection audit

## Live read-only discovery (2026-12-02)

The Neon account was inspected through read-only project and branch operations. The exact production target is:

- Project: `Executive-Visuals Pro`
- Project ID: `dawn-credit-96457353`
- Default/primary branch: `production`
- Branch ID: `br-mute-thunder-befc5kjf`
- Current branch state: `ready`
- Protected: **false**

The isolated staging project is a separate resource:

- Project: `Executive-Visuals-Staging-Isolated`
- Project ID: `hidden-boat-85273783`
- Default branch: `staging`
- Branch ID: `br-rapid-cherry-bemy096c`
- Protected: **false**

The staging branch being unprotected is not a reason to use the production-capable project for staging work. The Batch 220 identity allowlist remains unchanged.

## Implemented

- Adds a read-only Neon API audit for the exact production project and branch.
- Requires the fixed project ID, branch ID, branch name, default and primary flags to match.
- Requires the branch to be in the ready state.
- Reports an unprotected production branch as blocked.
- Never sends PATCH/POST/DELETE requests and never changes Neon settings.
- Rejects attempts to audit the isolated staging branch or any other branch using the production audit.
- Keeps the API key out of results and logs.
- Adds unit coverage for protected, unprotected, non-ready, wrong-target, malformed identity, HTTP error, missing key and missing confirmation cases.
- Adds a manual-only GitHub Actions workflow with an explicit read-only confirmation input.

## Run

Local read-only audit:

```sh
NEON_API_KEY=... NEON_PRODUCTION_BRANCH_AUDIT_CONFIRMATION=READ_ONLY npm run audit:neon-production-branch-protection
```

CI contract tests:

```sh
npm run verify:neon-production-branch-protection
```

For the manual GitHub workflow, configure the repository Actions secret `NEON_API_KEY`, then dispatch **Neon production branch protection audit** with `confirm_read_only_audit=true`.

The workflow requires no paid infrastructure, database connection string, SQL role or storage credentials.

## Owner action remains separate

The live production branch is currently unprotected. This batch intentionally does not change that setting. Enabling Neon branch protection on the production branch is a production infrastructure change and requires an explicit owner decision after reviewing the operational effects. Until it is protected and the read-only audit passes, production database launch readiness remains blocked.

No production rows, schema, branch data, credentials, storage objects, branch settings or deployments were modified by this batch.
