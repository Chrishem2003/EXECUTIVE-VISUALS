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

## Owner-approved protection attempt (2026-12-02)

The owner explicitly approved enabling protection on the exact production branch above. Immediately before the update, the branch was re-read and confirmed to be the expected default, primary, ready production branch with `protected=false`. The Neon API rejected `protected=true` with HTTP 422 and the message that the account had reached its maximum number of protected branches and must upgrade its plan or reduce the number of existing protected branches.

A read-only inventory then checked every branch in both connected Neon projects. No existing branch in either project was reported as protected, so there is no safe existing protection to remove. The production branch remains **unprotected**. No production data, schema, credentials, branch settings or deployments were changed.

Neon's current plan documentation lists protected branches as a paid-plan feature (Launch and Scale). Those plans are usage-based with no monthly minimum, but compute and storage are billable. This repository change does not upgrade the account or authorize paid usage. Any upgrade requires a separate cost review and explicit owner approval.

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

The live production branch is currently unprotected because Neon rejected the owner-approved protection request under the account's current protected-branch allowance. Do not retry by unprotecting an unrelated branch: the complete inventory found no protected branches in either connected project. The remaining Neon-native path is a plan upgrade that includes protected branches; this must not be performed until exact usage-cost implications are reviewed and separately approved. Until Neon protection is enabled and the read-only audit passes, production database launch readiness remains blocked. In the meantime, retain the application-side safeguards, restrict production credentials, require reviewed/approved production migrations, and maintain verified backups.

No production rows, schema, branch data, credentials, storage objects, branch settings or deployments were modified by this batch.
