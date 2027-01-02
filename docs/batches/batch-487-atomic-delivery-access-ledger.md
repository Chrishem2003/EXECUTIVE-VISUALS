# Batch 487 — Atomic delivery access ledger

## Objective

Harden Batch 486 so grant creation, access decisions, expiry events and revocation are transactional database operations. Add a project-owner grant listing API and a final grant-state check immediately before issuing a private storage redirect.

## Competitive engineering benchmark

- Runway's Agent and Workflows product direction demonstrates the value of reusable multi-step creative pipelines and controlled generation approvals. Executive Visuals should pair that orchestration with a verifiable delivery and billing ledger. Sources: https://runway.com/product/agent and https://runway.com/workflows
- Frame.io provides secure share permissions, expiry and watermarking. We are building a first-party grant ledger with project ownership, revocation and event history as the underlying trust layer. Sources: https://frame.io/features/present and https://frame.io/security
- Canva Enterprise makes brand governance and approval controls central to team production. The customer-delivery layer should be joined to brand-approved, version-pinned campaign packages. Sources: https://www.canva.com/help/about-canva-enterprise/ and https://www.canva.com/business/features/brand/

## Implemented

- Added create_customer_delivery_grant Postgres RPC: inserts a grant and its creation event in one transaction; includes an idempotency key and concurrency-safe conflict handling.
- Added resolve_customer_delivery_grant RPC: locks the grant row, makes the active/revoked/expired decision and appends the corresponding event in the same transaction.
- Added revoke_customer_delivery_grant RPC: locks and updates the grant and appends the revocation event atomically.
- Added list_customer_delivery_grants RPC for owner-scoped project history without exposing token hashes.
- Restricted all RPC execution to service_role; public, anon and authenticated roles cannot call these functions.
- Updated the server adapter to use RPCs instead of separate REST table writes.
- Added an owner-only project endpoint: GET /api/core-postgres/projects/:projectId/delivery-grants.
- Added Campaign Factory controls to list grants, inspect expiry/revocation state and revoke active customer access; the UI never displays raw bearer tokens or token hashes.
- Rechecks grant state immediately before creating a private storage redirect, narrowing the window for revocation races.
- Added tests for atomic lifecycle semantics, expiry, revocation, project isolation, listing and revocation-before-redirect.

## Security semantics and limits

- The raw token is returned only once and never stored; the database stores its SHA-256 hash.
- The row lock serializes access-state decisions against revocation. A download already authorized and past the final state check is an in-flight operation; revocation blocks subsequent checks, while the private storage URL remains short-lived (90 seconds).
- The owner listing endpoint does not expose raw tokens or token hashes.
- Recipient email remains an informational label, not verified identity. Identity-bound customer portal access and one-time email challenge are not claimed as complete.
- The migration is source-only. It has not been applied to the isolated staging database or production.
- No production deployment, merge, paid infrastructure, provider generation, publishing or billing/credit movement is part of this batch.

## Verification

- npm run verify:customer-delivery-grants
- npm run verify:customer-delivery-handoff
- npm run typecheck
- npm run build

The grant lifecycle command includes the grant store, proxy race and owner-only API contract tests.

## Next acceptance

1. Customer identity binding: authenticated customer portal or one-time email challenge with rate limits and anti-enumeration.
2. Owner UI for active/expired/revoked grants, per-file access history and immediate revocation.
3. Delivery receipt with signed package revision, recipient identity, manifest digest and download evidence.
4. Apply and test migrations only on the isolated staging branch after explicit approval.
