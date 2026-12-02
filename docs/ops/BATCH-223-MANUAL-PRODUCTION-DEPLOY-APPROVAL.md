# Batch 223 — Manual production deployment approval gate

## Discovery

The existing Cloudflare production deployment workflow previously ran on pushes to `main` and also allowed manual dispatch. When the repository production token was present, a qualifying main-branch push could deploy without a per-release owner confirmation.

That behavior conflicts with the platform's staging-first and no-unapproved-production-deployment policy.

## Implemented

- Removed automatic push-triggered production deployment.
- Production deployment now runs only through `workflow_dispatch`.
- Added required boolean input `confirm_production_deploy`, defaulting to false.
- Job runs only when the confirmation is true **and** the selected ref is exactly `refs/heads/main`.
- Added GitHub Environment `production` so repository administrators can configure required reviewers, environment-scoped secrets and deployment protection rules.
- Removed the previous silent-success path when the Cloudflare token is absent. A confirmed deployment now fails closed if the protected environment does not provide `CLOUDFLARE_API_TOKEN`.
- Retained FFmpeg/FFprobe, C2PA native binary, typecheck and full build checks before deploy.
- Added static workflow contract tests to prevent accidental restoration of push-triggered production deploys.

## Required repository configuration

Repository administrators should configure the GitHub Environment named `production` with:
- Required reviewer(s) who are authorized to approve production deployment.
- `CLOUDFLARE_API_TOKEN` stored as an environment secret, scoped to the exact production resources needed by Wrangler.
- Deployment branch policy restricted to `main`.

The workflow's boolean confirmation is an additional explicit operator action; it is not a substitute for environment reviewer approval. If environment protection rules are not configured in GitHub settings, the environment name alone does not create a reviewer gate.

## How to deploy after review

1. Confirm the intended release commit is merged to `main`.
2. Review the successful CI and release evidence for that exact commit.
3. Open Actions → **Cloudflare production deployment**.
4. Select branch `main`.
5. Set `confirm_production_deploy=true`.
6. Obtain the configured production Environment reviewer approval.
7. Confirm the workflow completes the build before invoking Wrangler.

## Safety

- No deployment was triggered by this change.
- No Cloudflare token, environment secret, production Worker, route, D1/R2 binding or domain was modified.
- No production database or customer data was accessed.
- No paid service or infrastructure was provisioned.
- The workflow is now manual-only, but environment reviewer rules still require administrator configuration in repository settings.

## Verification

Run:

```sh
npm run verify:production-deploy-gate
```

This contract test ensures the workflow remains manual-only, confirmation-gated, main-branch-only, environment-scoped, and fail-closed on missing credentials.
