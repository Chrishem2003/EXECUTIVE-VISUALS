# Batch 238 — Render production auto-deploy safety audit

## Verified live configuration

On 2026-12-02, the connected Render workspace reported:

- Production service: `EXECUTIVE-VISUALS`
- Service ID: `srv-dblblnlg1s2s73e8bl00`
- Repository: `Chrishem2003/EXECUTIVE-VISUALS`
- Linked branch: `main`
- `autoDeploy=yes`
- `autoDeployTrigger=commit`
- Production URL: `https://executive-visuals.onrender.com`

The separate `executive-visuals-cloud-staging` service reports `autoDeploy=no` and `autoDeployTrigger=off`.

The production service's latest deployment on 2026-12-02 was triggered by a new commit and became live successfully. This proves the risk is active, not merely a stale setting report.

## Implemented in this batch

- Add a read-only Render API auditor bound to the exact production service ID, name, repository, branch and service type.
- Require both `autoDeploy=no` and `autoDeployTrigger=off`; either legacy or current metadata indicating automatic deployment causes a fail-closed result.
- Never log API response bodies, API credentials or connection details.
- Add unit tests for enabled auto-deploy, identity mismatch, missing credentials, malformed responses, HTTP failures and network failures.
- Add a manual-only GitHub Actions audit workflow, restricted to the `main` ref and protected `production` environment.
- The workflow performs a GET-only configuration audit. It does not change service settings, trigger deployments or modify environment variables.

## Required operator configuration

1. Keep the workflow and credential setup dormant while issue #953's explicit staging-cutover safety hold remains open.
2. After issue #953 is resolved, configure the repository Environment named `production` with required reviewers and add a dedicated Render API credential as the environment secret `RENDER_API_KEY`. Do not place it in the application service's runtime environment or commit it.
3. Only after separate owner approval, run **Render production auto-deploy safety audit** manually from the `main` branch with `confirm_read_only_audit=true`.
4. If the audit reports automatic deployment enabled, stop and report the result. Do not change Render settings under the current issue #953 hold.

## Important outstanding action

This code does not and cannot silently change the Render service configuration. The connected Render tools currently provide service inspection but no service-settings update operation. Issue [#953](https://github.com/Chrishem2003/EXECUTIVE-VISUALS/issues/953) explicitly prohibits auto-deploy changes while the SQLite-to-PostgreSQL staging cutover is unresolved. Therefore keep the live setting untouched and treat issue [#1039](https://github.com/Chrishem2003/EXECUTIVE-VISUALS/issues/1039) as a deferred control item. Revisit it only after issue #953 is resolved and the owner separately approves the setting change.


## CI reliability fixes discovered during exact-head verification

The initial CI run exposed several repository-wide blockers unrelated to the Render audit. They are corrected in this batch so the release-safety checks can run against a working pipeline:

- The pinned FFmpeg daily release from 2026-11-11 had aged out of upstream retention and returned HTTP 404. The setup script now pins the 2026-11-30 monthly release asset `ffmpeg-N-129410-g7deb6639f9-linux64-gpl.tar.xz`, verifies the published SHA-256 digest, and checks the exact binary version. The upstream release page documents the monthly-build retention policy.
- The synthetic video-pricing fixture expired on 2026-12-01, making cost-estimate API tests fail from 2026-12-02 onward. Its test-only expiry is now safely in the future.
- The assurance-summary test expected one overdue action while also including a personal action with the same 2026-12-01 deadline. The expected count is corrected to two.
- The monthly cashflow integration test assumed its rolling +30-day and +60-day dates always fell into different calendar months. It now explicitly handles the same-month case while preserving the independent rolling-horizon assertions.

A static test protects the FFmpeg release tag, asset name, SHA-256 and version pin. The live release download/checksum is still verified by the CI setup script itself.


## Unified disaster-recovery readiness

- Add a pure aggregator that combines the approved isolated Neon recovery-readiness evidence with the dedicated offsite media-backup audit.
- Validate the exact isolated Neon project/branch and the approved source/destination bucket identities; reject production or mismatched targets.
- Report PostgreSQL history retention, latest snapshot age, media RPO age, integrity counts and storage budget without exposing credentials or object URLs.
- Never claim launch readiness from configuration checks alone. The unified report always keeps `launchReady=false` and records `RECOVERY_TIME_OBJECTIVE_NOT_MEASURED` until a full restore drill establishes measured RTO.
- Missing, corrupt or over-budget media backups block readiness; stale media evidence requires a new verified staging backup; manifest-only checks explicitly warn that full object read-back was not performed.
- Add a manual-only, staging-protected workflow with separate confirmations for the audit, private bucket, lifting issue #953's safety hold, and optional full-object read-back.

The unified runner depends on the read-only Neon and media audit adapters in Batch 237. It fails closed with an explicit dependency message until those adapters are merged. The workflow must not be run while issue #953 remains open; no secrets, environment variables, bucket or database were created or changed in this batch.

## Safety

- Read-only API call only; no Render update or deploy API is called.
- No secrets are exposed in logs or receipts.
- No staging service, environment variable, database, storage bucket, branch, paid resource or production deployment is changed.
- No auto-deploy configuration is inferred from repository YAML; the audit checks Render's actual service-level metadata.

## Verification

```sh
npm run verify:render-production-autodeploy
```

The live audit requires the protected GitHub Environment secret `RENDER_API_KEY` and is run separately through the manual workflow.

## 2026-12-04 staging integration boundary

This change is being validated on `staging/release-integration-2026-12-04`, not merged to `main`. This keeps the current production auto-deploy and SQLite-to-PostgreSQL cutover hold intact. The dormant audit workflows remain manual-only and must not be run until their documented owner confirmations and safety conditions are satisfied.
