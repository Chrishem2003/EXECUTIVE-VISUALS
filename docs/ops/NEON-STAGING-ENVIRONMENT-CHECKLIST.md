# Neon staging environment checklist

This checklist distinguishes GitHub Actions credentials from the runtime configuration used by the deployed Executive Visuals API and worker. GitHub environment secrets are **not automatically copied into Render**.

Never commit secret values or paste them into issues, pull requests, logs or chat. Set secret values directly in the Render staging service's Environment page.

## 1. GitHub Actions — private storage acceptance only

The manual workflow uses the protected GitHub `staging` environment:

| Name | GitHub setting |
|---|---|
| `NEON_STORAGE_ENDPOINT` | Secret |
| `NEON_STORAGE_REGION` | Variable |
| `NEON_STORAGE_ACCESS_KEY_ID` | Secret |
| `NEON_STORAGE_SECRET_ACCESS_KEY` | Secret |
| `NEON_STORAGE_BUCKET` | Variable |

These values allow the workflow to verify one temporary object in the private staging bucket. They do not configure the deployed API.

## 2. Render staging API — application identity and authentication

Set these on the **staging service only**:

| Name | Requirement |
|---|---|
| `AUTH_MODE` | `supabase` |
| `SUPABASE_URL` | Existing Supabase project URL used for authentication and asset metadata |
| `SUPABASE_PUBLISHABLE_KEY` | Public authentication key |
| `SUPABASE_SECRET_KEY` or `SUPABASE_SERVICE_ROLE_KEY` | Server-only metadata and project authorization credential |
| `NEON_STAGING_RUNTIME_ENABLED` | `true` |
| `NEON_STAGING_BRANCH_NAME` | `staging` or `executive-visuals-staging` |
| `NEON_STAGING_PROJECT_ID` | Approved isolated Neon project ID |
| `NEON_STAGING_BRANCH_ID` | Approved isolated Neon branch ID |
| `NEON_STAGING_ENDPOINT_ID` | Endpoint ID matching the database URL host |
| `NEON_STAGING_DATABASE_NAME` | Database name matching the URL path |
| `NEON_DATABASE_URL` | Pooled PostgreSQL connection URL using the least-privilege `executive_visuals_api_login` role |
| `NEON_STAGING_RUNTIME_ENABLED` | `true` only after the Neon queue, financial and approval schema is verified |

Neon holds the staging queue, approvals and financial ledger. Supabase remains the existing identity and asset-metadata authorization boundary in this hybrid integration. The API login must not be the Neon owner role and must not inherit the worker role.

## 2A. Render staging worker — separate least-privilege identity

The worker must never reuse the API database or storage credentials:

| Name | Requirement |
|---|---|
| `NEON_WORKER_DATABASE_URL` | Pooled PostgreSQL URL using only `executive_visuals_worker_login` |
| `NEON_WORKER_STORAGE_ENDPOINT` | Exact private staging branch S3 endpoint |
| `NEON_WORKER_STORAGE_REGION` | Endpoint region |
| `NEON_WORKER_STORAGE_ACCESS_KEY_ID` | Separate worker-scoped Neon storage credential ID |
| `NEON_WORKER_STORAGE_SECRET_ACCESS_KEY` | Matching worker-only secret |
| `NEON_WORKER_STORAGE_BUCKET` | `executive-visuals-media` |

The worker process maps these worker-only values into its private runtime configuration. It fails closed if any are missing, if the database URL is not pooled or does not use the worker login, or if a worker credential equals the API credential. Do not grant the API login membership in the worker role or the worker login membership in the API role.

## 3. Render staging API — private object storage

| Name | Requirement |
|---|---|
| `CLOUD_MEDIA_STORAGE_PROVIDER` | `neon` |
| `NEON_STORAGE_ENDPOINT` | Exact S3-compatible endpoint for the approved private bucket |
| `NEON_STORAGE_REGION` | Endpoint region |
| `NEON_STORAGE_ACCESS_KEY_ID` | Branch-scoped storage access key |
| `NEON_STORAGE_SECRET_ACCESS_KEY` | Matching secret access key |
| `NEON_STORAGE_BUCKET` | `executive-visuals-media` |

The bucket must remain private. The application intentionally rejects an unexpected bucket name.

## 4. Worker and remote execution — keep disabled until prerequisites pass

For the opt-in same-container staging worker:

| Name | Requirement |
|---|---|
| `NEON_STAGING_APPLICATION_DISPATCH_ENABLED` | `true` only after application readiness |
| `NEON_STAGING_WORKER_PROCESS_ENABLED` | `true` |
| `NEON_STAGING_WORKER_IN_PROCESS_ENABLED` | `true` |
| `CLOUD_VIDEO_WORKER_ENABLED` | `true` |
| `VIDEO_GATEWAY_ENABLED` | `true` |
| `VIDEO_GATEWAY_ALLOW_REMOTE` | `true` only after provider and billing verification |
| `NEON_STAGING_WORKER_RELEASE_READY` | Keep unset/false until the worker is observed healthy and the release is explicitly approved |

Do not set the release-ready flag merely because the variables exist. The API fails closed while Neon dispatch is enabled but the worker is not released.

## 5. Provider credentials — choose at least one exact, billing-capable provider

### FAL option

- `FAL_VIDEO_MODEL` — exact model/endpoint identifier.
- `FAL_KEY` — server-side generation credential.
- `FAL_BILLING_KEY` — billing usage credential; if the provider account supports the same key for billing, it can use the same secret.

### Runway Model Router option

- `RUNWAY_MODEL_ROUTER_ENABLED=true`
- `RUNWAY_VIDEO_ALLOW_REMOTE=true`
- `RUNWAY_VIDEO_ROUTER_CONFIG` — saved router configuration slug.
- `RUNWAY_API_KEY` or `RUNWAYML_API_SECRET` — server-side credential.
- `RUNWAY_OUTPUT_HOSTS` — comma-separated allowlist of exact provider output hosts.

At least one provider adapter must be configured. No model fallback is enabled by this checklist.

## 6. Customer credit conversion

- `NEON_CUSTOMER_CREDITS_PER_USD` — required positive integer set from the approved customer-credit and margin policy.

Do not guess this value. It controls the customer credits quoted and settled against verified provider USD costs. Review provider rates, plan allowances, desired gross margin, taxes, refunds and payment fees before choosing it.

## 7. Operational limits

- The embedded worker is a staging evaluation mode, not a production always-on worker.
- Render Free web services spin down after 15 minutes without inbound HTTP/WebSocket traffic; local files are ephemeral. Do not use local SQLite or local media as durable production storage.
- Render Free does not include background-worker services. A dedicated production worker requires paid compute or a different always-on host.
- No production secrets, Render configuration or deployment should be changed as part of this staging checklist.

## Activation order

1. Complete and pass the manual GitHub private-storage round-trip.
2. Set and verify the staging application identity and Supabase authentication/metadata variables.
3. Set provider credentials and the reviewed customer-credit conversion.
4. Enable the staging worker process and verify its startup/readiness logs.
5. Confirm actual customer-credit quote, provider cost settlement and private output publication.
6. Only then set the worker release-ready flag and run a controlled staging generation.

Never enable remote generation or customer checkout in production until the complete end-to-end path and recovery controls have been verified.


## Verified account state — 29 November 2026

These facts were checked against the connected Neon and Render staging resources. Secret values are intentionally not recorded here.

| Item | Verified state |
|---|---|
| Neon project | `hidden-boat-85273783` — isolated Executive Visuals staging |
| Neon branch | `staging` / `br-rapid-cherry-bemy096c` |
| Database | `executive_visuals` |
| PostgreSQL endpoint | `ep-floral-bird-bew4kq75` in `aws-us-east-2` |
| API role | `executive_visuals_api_login`; LOGIN enabled; BYPASSRLS disabled |
| Worker role | `executive_visuals_worker_login`; LOGIN enabled; BYPASSRLS disabled |
| Batch 169 | Migration 0010 applied to the isolated staging branch; PR #933 merged |
| Batch 170 | Migration 0011 is in PR #934; not applied to the connected branch |
| Render staging API | `executive-visuals-cloud-staging`, Free plan, branch `feat/neon-staging-project-identity-batch-153a-2026-11-28` |
| Supabase server key | User confirmed `SUPABASE_SECRET_KEY` was added to Render staging; never copy it into Git or chat |
| Neon storage credentials | Separate active API and worker read/write credentials exist; the worker credential is named `Executive Visuals Render staging worker media 2026-11-29` and expires 27 February 2027. Non-secret endpoint, region and bucket values are set in Render; access-key ID and secret values still need to be entered there |
| Provider credentials | No FAL or Runway generation key has been confirmed in Render staging |
| Runtime DB URLs | Dedicated pooled API and worker URLs set directly in Render staging on 29 November; secret values are not recorded here |
| Credit conversion | `NEON_CUSTOMER_CREDITS_PER_USD` remains unset/unapproved |
| Worker release | Embedded worker remains disabled; `NEON_STAGING_WORKER_RELEASE_READY` must remain false |

### Free-tier worker decision

Render's current Free-instance documentation does not include free background-worker services. The supported $0 staging path is the existing, opt-in embedded worker inside the Free staging API service. It shares the API service's compute, can spin down after 15 minutes without inbound traffic, and is for low-volume staging evaluation only. Do not describe it as an always-on production worker.

The embedded worker is already implemented in `server/embedded-neon-staging-worker-runtime.mjs`. It requires all four runtime/dispatch/process gates plus its own worker database and private-storage credentials. Starting it does not set the separate worker release gate.

### Remaining secure configuration

Set any missing secret values directly in the Render staging service Environment page. Never paste database URLs, Neon S3 secret keys, Supabase secret keys, FAL keys or Runway keys into chat, GitHub issues or pull requests. The exact key names are listed above; secret values are not required in this document.


## Live application observation — 29 November 2026

The staging homepage was fetched after the Render environment update and returned the actual Executive Visuals creative-production interface. The visible workspace reported zero projects, zero stored assets and zero active jobs; FFmpeg/FFprobe were reported ready. The same page explicitly warned that persistence was not confirmed and identified application-local SQLite plus local media disk.

This confirms that the web application is serving a real interface, but it does **not** prove customer generation or durable project storage. Do not mark the commercial workflow complete until:
- The primary application database is moved off ephemeral local SQLite to a verified durable PostgreSQL store.
- Media is written to private object storage and retrieved through the authorized asset service.
- A real provider job is accepted, processed, billed, published and downloaded.
- A restore exercise proves project and asset recovery.


### Staging owner sign-in finding

The dedicated `Executive Visuals Staging` Supabase project currently has zero `auth.users` rows. The existing confirmed owner account is in the separate `Chrishem Project`; Supabase Auth users do not automatically carry across projects.

The staging project already has one `platform_owner_identity` row matching the configured owner email and an enabled `auth.users` bootstrap trigger named `bootstrap_verified_platform_owner`. The staging login page exposes **Create account** and states that email confirmation is required.

**Owner onboarding action:** create the account from the Executive Visuals staging login page using the same owner email, then confirm the email. The staging trigger is designed to assign the owner role automatically after confirmation. Do not copy users or data from the old project, and do not manually insert a platform-admin row.


### Supabase RLS acceptance evidence — 29 November 2026

Read-only catalog inspection and a rollback-only two-tenant transaction verified:

- All 122 tables in `executive_visuals` have RLS enabled.
- Anonymous has no SELECT/INSERT/UPDATE/DELETE table privileges on those 122 tables.
- `anon` and `authenticated` have `BYPASSRLS=false`; `service_role` has `BYPASSRLS=true` and the required server-side table privileges.
- The 92 RLS-enabled tables without policies are default-deny for authenticated clients.
- Temporary tenant A and tenant B records were visible only to their respective authenticated JWT subjects across `projects`, `assets` and `jobs`; the transaction was rolled back.
- The `financial_admin_audit`, `owner_security_events` and `platform_admins` AAL2 policies are catalogued as **RESTRICTIVE**, so they combine with the owner policies using AND semantics.
- Authenticated users do not have UPDATE or DELETE table privileges on `jobs`; the corresponding older RLS policies are inert. The owner-scoped video-budget approval INSERT policy is intentional: the server-side enqueue function still enforces the customer's budget policy and available credits.

No Supabase schema or data was changed during these verification tests.


### Supabase API key verification finding

On 29 November, the Render staging service was configured with the dedicated staging project's `SUPABASE_URL` and active publishable key. The creative-artifact Postgres adapter was enabled, but its live REST readiness check returned HTTP 401 using the configured server secret key.

This means the current `SUPABASE_SECRET_KEY` is not accepted by the dedicated staging project's Data API (likely a key from the other Supabase project or a stale/disabled key). The public key and URL are now aligned to `Executive Visuals Staging`; the server secret must also be replaced with a matching active secret key from that same project.

**Do not paste the secret into chat or Git.** Replace `SUPABASE_SECRET_KEY` directly in the Render staging Environment page using the secret key from the `Executive Visuals Staging` dashboard. Keep the old `Chrishem Project` and its data untouched. Until the health check reports `creativeArtifacts.ready=true`, durable creative-artifact writes are not accepted.


### Latest staging health snapshot — after Render environment updates

The live `/api/health` response currently reports:

- Supabase Auth mode configured; encrypted opaque-cookie sessions enabled.
- FFmpeg and FFprobe available.
- Primary application database still SQLite and media storage still local disk.
- Creative-artifact Postgres flag enabled, but its Supabase REST check is blocked by HTTP 401 from the server secret key.
- Cloud media/timeline and media-job APIs remain disabled.
- Embedded video worker remains inactive; remote execution gates are false and no FAL/Luma provider credential is configured.
- Billing remains disabled; Paddle and Pesapal credentials/webhook configuration are not ready.

This is the current honest release state. Do not mark generation, durable project storage, billing or paid launch as complete based only on the UI loading or the database migrations passing CI.


The administrator policy check was also exercised in a separate rollback-only transaction: a temporary owner with AAL2 could read the admin, financial-audit and owner-security rows; the same owner at AAL1 could read none; a non-owner at AAL2 could read none. All temporary users and rows were rolled back.


The final grant-count query confirmed 122/122 tables have RLS, zero tables grant any DML privilege to `anon`, 30 tables grant some client privilege to `authenticated` (guarded by the policies tested above), and the server `service_role` has the expected table privileges where required (116 SELECT, 114 INSERT, 111 UPDATE and 97 DELETE grants).
