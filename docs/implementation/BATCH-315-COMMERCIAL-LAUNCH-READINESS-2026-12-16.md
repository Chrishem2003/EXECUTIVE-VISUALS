# Batch 315 — Commercial launch readiness and current release truth

**Audit date:** 2026-12-16  
**Scope:** Documentation-only reconciliation on the isolated staging integration line. No production deployment, hosted migration, payment activation, provider call, or infrastructure change is performed by this batch.

## Current repository and deployment evidence

- Mainline head at audit: `3d21a227b220164819510a9d851dc3f41eab0ac1` (consolidated release-candidate commit).
- Isolated staging branch: `feat/agency-business-intelligence-release-batch-2026-12-05`.
- Staging head: `4cf1a04709c92b9a1428223abc17532267eb793c`.
- Render staging service `executive-visuals-cloud-staging` is configured to this branch, with automatic deploy disabled. Latest recorded deployment for the staging head reports `live`.
- PR #1721 remains open, non-draft, targets `main`, and GitHub reports it mergeable with a clean merge state. Its exact head has 65 completed checks: 63 success, one neutral and one skipped; none pending.
- PR #1721 contains 13 commits not yet in main. Merging it into `main` would cross the production release boundary. This batch therefore keeps it on the isolated staging line.
- The current mainline check snapshot has 63 completed check runs: 61 success, one neutral and one skipped. These are CI results, not proof of hosted storage, checkout, or customer-journey acceptance.

## Persistence and execution truth

The core application still initializes the legacy SQLite database through `openDatabase(DB_FILE)` in `server/index.mjs`. The core PostgreSQL project/workflow APIs are guarded by `CORE_POSTGRES_PROJECTS_ENABLED`; the migration design explicitly describes an asynchronous repository cutover and does not switch the synchronous SQLite request handlers merely by supplying a PostgreSQL URL.

The staging acceptance evaluator requires evidence, not provider labels:

- verified Neon/PostgreSQL connection and applied migration ledger;
- verified backup and restore;
- private object storage readiness;
- authenticated media API;
- active worker supervisor or a recent separate-worker heartbeat;
- provider execution explicitly disabled during no-cost acceptance.

The latest observed staging startup log showed the API listening successfully and emitted Node's experimental SQLite warning. A later SIGTERM was recorded; no application exception was present in the returned log window. Because the service is on the Free plan and no fresh successful health/readiness response was established in this audit, deployment status must not be presented as full runtime acceptance.

## Remaining public-launch gates

Public release remains **NOT APPROVED** until evidence is attached for each item:

1. Complete core PostgreSQL repository cutover, or an operator-confirmed persistent volume for the SQLite/media pair; prove tenant isolation with the real application role.
2. Private media upload, read-back, download, deletion/retention and cross-tenant denial against the isolated staging store.
3. Durable worker claim, heartbeat, retry, cancellation, restart recovery and output ingestion against hosted infrastructure.
4. Backup restore drill with recorded recovery point and recovery time; monitoring and alert delivery.
5. Paddle and Pesapal sandbox checkout, signed webhook verification, idempotent subscription state changes, refunds/cancellations, and financial reconciliation.
6. Customer credit reservation before provider dispatch, actual-cost settlement after completion, failed-job refund rules, and margin reporting by provider/model/customer.
7. Authenticated end-to-end journey: register, subscribe, pay, create brief, generate, edit, render, export, download and recover after restart.
8. Browser acceptance for owner, member, reviewer and viewer permissions, including MFA/AAL2 and session revocation where required.

A green CI suite or a Render deployment marked `live` does not satisfy these hosted acceptance gates.

## Commercial pricing and unit-economics guardrails

Use provider-cost-aware credits, not a fixed number of premium generations per subscription. Every quote must be based on model, resolution, output duration, input/reference media, audio mode and the current dated provider rate card. Customer credits must be reserved before billable dispatch and reconciled to actual provider cost after completion.

Official Runway Dev pricing checked 2026-12-15 lists:
- Seedance 2.5: $0.30/output second at 720p, $0.68/output second at 1080p, and $1.10/output second at 4K.
- Kling 4.0: $0.157/output second at 720p and $0.235/output second at 1080p.
- Runway Dev credits are priced at $0.01 each.

Illustrative text-to-video provider cost, before reference inputs, retries, storage, payment fees, taxes and support:
- 10 seconds Seedance 2.5 at 1080p: $6.80 provider cost.
- 10 seconds Kling 4.0 at 1080p: $2.35 provider cost.

At a 70% gross-margin target, the simple revenue floor before payment fees and other overhead is provider cost divided by 0.30: approximately $22.67 and $7.84 respectively. These are cost-planning examples, not final customer prices or guaranteed margins. The $9 entry tier must therefore use a tightly capped allowance of lower-cost operations and must not silently include premium 1080p/4K generations.

Proposed subscription tiers remain hypotheses pending customer interviews and actual cost telemetry:
- Starter Creator: $9/month
- Professional: $29/month
- Studio: $79/month
- Agency: $199/month
- Enterprise: custom

Measure gross margin per completed export and per customer cohort, not only subscription revenue. Separate recurring subscription revenue from credit top-ups and agency/enterprise services. Set spend caps, idempotency and provider allowlists before enabling any paid generation.

## Official pricing references

- Runway Dev pricing: https://dev.runway.com/pricing
- Runway Dev pricing guide: https://docs.dev.runwayml.com/guides/pricing/
- Google Cloud Model Garden pricing: https://cloud.google.com/model-garden/pricing

## Merge and deployment policy

- Keep the canonical staging branch and Chris's existing Render workspace.
- Consolidate PRs only after reviewing exact base/head ancestry, changed files, current checks and whether the work is already represented on main.
- Do not merge the staging release candidate into `main`, run hosted migrations, enable paid provider execution, change secrets, add paid infrastructure, or trigger a production deploy under this batch.
- Close an obsolete PR only after its unique commits and behavior are verified as represented by a merged replacement.
- Attach evidence for each gate above before requesting public-launch approval.
