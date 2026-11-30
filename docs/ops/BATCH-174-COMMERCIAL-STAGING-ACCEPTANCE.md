# Batch 174 — Commercial staging acceptance gate

## Why this batch exists

A successful HTTP health response is not proof that a commercial creative platform can safely onboard customers. This batch adds a secret-free acceptance evaluator for the isolated staging environment. It fails closed when durable project data, creative artifacts, private media, real video execution or payment-provider acceptance is not ready.

## Run

From the repository root:

```bash
STAGING_BASE_URL=https://executive-visuals-cloud-staging.onrender.com node scripts/verify-commercial-staging.mjs
```

The check reads only `GET /api/health`. It does not read, print, transmit or require provider credentials, Supabase keys, user tokens or payment secrets.

## Acceptance gates

- Supabase Auth and encrypted server-managed sessions are configured.
- Project metadata is backed by a verified durable database and survives deploys.
- Creative direction and storyboard artifacts pass durable-storage checks.
- Private cloud media is enabled and ready; local disk does not count.
- A provider-backed remote video worker is enabled with explicit execution gates, a provider credential and an output-host allowlist.
- Billing has provider credentials, webhook verification and successful Paddle/Pesapal sandbox readiness.

The evaluator intentionally does not equate configured flags with successful provider calls. It also does not claim a real render, upload, payment, backup restore, alert delivery, or owner MFA test; those require separate end-to-end acceptance evidence.

## Current staging observation — 2026-11-30

The live staging health endpoint returned HTTP 200, but reported SQLite as the application database, local disk as media storage, creative artifact persistence failing with `CREATIVE_ARTIFACT_DATABASE_HTTP_401`, cloud media disabled, remote video worker disabled, and billing disabled. This is a failed commercial acceptance result, not a green launch signal.

## Credential repair boundary

The connected Supabase project integration can inspect project metadata and publishable keys, but does not expose the server-only secret key. Supabase secret keys bypass RLS and must remain in a server-side secret store. The owner must retrieve the key from the Supabase Dashboard (Project Settings → API Keys) and store it directly in Render as `SUPABASE_SECRET_KEY`. Never paste it into chat, GitHub, a browser bundle or logs.

After the owner updates the key, re-run this script. A successful health result is necessary but not sufficient: continue with owner sign-in/MFA, non-owner denial, private upload/download tenant isolation, project restart recovery, provider-backed video generation, webhook replay protection, backup restore and real alert-delivery tests.

## Scope and safety

- Staging only. No production deploy, production migration, paid resource provisioning, or live customer charge.
- No weakening of RLS, owner verification, MFA, budget checks or remote-execution approval.
- No claim of commercial readiness until all gates and the separate customer journeys pass.
