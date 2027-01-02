# Batch 486 — Revocable customer delivery grants

## Objective

Turn the Batch 485 integrity-checked handoff into a durable, revocable access contract. A storage signed URL is a bearer credential that cannot be revoked by Executive Visuals before its expiry. The new customer-facing link is instead an application proxy that resolves a persisted grant, checks its state, re-verifies the private asset and only then creates a short-lived storage redirect.

## Competitive reverse-engineering

Public product research shows that the category is moving beyond single-prompt generation:

- Runway Agent coordinates end-to-end campaigns, uses reusable workflows and lets teams approve before paid generation. Its workflow documentation explicitly separates workflow creation from the generation approval/credit step. Sources: https://runway.com/product/agent and https://help.runwayml.com/hc/en-us/articles/53645211363475-Building-and-running-Workflows-with-Agent
- Runway Workflows can chain models and utilities into versioned API endpoints, reinforcing the need for reusable, version-pinned production pipelines. Source: https://runway.com/workflows
- Runway's creative workflow product surfaces optimization for quality, speed or cost, so routing economics must remain a first-class platform capability. Source: https://runway.com/solutions/teams/product-engineering
- Frame.io's share controls include view/comment/download permissions, passphrases, expiry and advanced watermarking; its enterprise offering adds stronger identity and forensic protections. Sources: https://frame.io/features/present and https://frame.io/security
- Canva Enterprise governs logos, fonts, colors and approval workflows across teams, showing that brand governance is a core enterprise buying requirement. Sources: https://www.canva.com/help/about-canva-enterprise/ and https://www.canva.com/business/features/brand/

Executive Visuals' opportunity is to join this creative orchestration with auditable rights, verified delivery, tenant-scoped customer access, revocation and measurable commercial outcomes. These trust and post-production controls are a product differentiator, not merely infrastructure.

## Implemented in this batch

- Added customer_delivery_handoff_grants with a cryptographically random 256-bit bearer token represented in storage only by its SHA-256 hash.
- Added owner/project/package lineage, manifest digest, asset binding snapshot, optional recipient email label, expiry and revocation metadata.
- Added append-only customer_delivery_handoff_events for creation, authorized downloads, denied downloads, expiry and revocation.
- Enabled RLS and removed public/anon/authenticated table access; only the server service role receives the required table privileges.
- Added a server-side grant store with strict input validation, hashed-token lookup, expiry checks, owner-scoped idempotent revocation and event recording.
- Wrapped Batch 485 handoffs so the customer receives application proxy links rather than direct storage URLs.
- Added a GET download proxy. Every request resolves the grant, verifies the asset bytes again, checks the recorded asset digest and current rights/consent evidence, then issues a 90-second private storage redirect.
- Added an owner-only project API to revoke a grant.
- Added IP-based request rate limiting to the public download route and no-store/no-referrer response headers.
- Added focused tests for token secrecy, expiry, revocation, cross-owner denial, asset mutation and rights withdrawal.

## Important limitations / acceptance gates

- recipient_email is currently a delivery label, not proof of recipient identity. The URL remains a bearer link. A verified customer login or one-time email challenge is a separate acceptance requirement before claiming identity-bound access.
- The migration is source-only and has not been applied to shared staging or production. Startup feature paths fail closed if the grant tables are missing.
- A database transaction/RPC for atomic grant mutation plus event insertion should be the next hardening step. This implementation fails the request if required event persistence fails, but the REST operations are separate transactions.
- The migration and runtime must be exercised against an isolated PostgreSQL/Supabase staging branch before enabling the feature for customers.
- No production deployment, migration application, provider generation, publication, payment, credit reservation/deduction or paid infrastructure is part of this batch.

## Verification

Run:

- npm run verify:customer-delivery-grants
- npm run verify:customer-delivery-handoff
- npm run typecheck
- npm run build

The new grant lifecycle test command is included in the pull-request quality workflow.

## Next acceptance

1. Add atomic Postgres RPCs for create/revoke/access-event writes and exercise concurrent revocation/download races.
2. Add verified recipient identity (customer portal session or one-time email challenge), grant listing and revoke controls in the owner workspace.
3. Add delivery receipts with recipient identity, manifest digest, accepted package revision, timestamps and per-file download evidence.
4. Run the new migration and end-to-end proxy tests on the isolated staging branch only after explicit approval.
