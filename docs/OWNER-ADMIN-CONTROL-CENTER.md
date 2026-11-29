# Owner Administration Control Centre

## Security boundary

This control centre is available only to the single verified owner configured by the server-side `PLATFORM_OWNER_EMAIL`. Every administrator API request requires a Supabase-authenticated, email-verified owner session with JWT assurance level `aal2`. The browser capability flag is presentation-only; server authorization is authoritative.

The Supabase staging project `bokxljngydmqrmktofwm` now has the initial owner role recorded in `executive_visuals.platform_admins`. The owner row was bootstrapped from the matching verified Auth user, with an audit record in `financial_admin_audit`. The migrations add read-only self-role visibility and restrictive AAL2 policies for administrator-role and financial audit reads. Authenticated users receive schema usage only; table grants remain limited to SELECT on `platform_admins` and `financial_admin_audit`, with no authenticated insert/update/delete/create privileges.

## Account controls

- Account directory status is fetched from Supabase Auth Admin API and merged with application usage metadata.
- Suspension uses Supabase Auth Admin `ban_duration=876000h` and then attempts global session revocation. If the ban succeeds but global revocation cannot be confirmed, the API returns an explicit partial state, invalidates local app sessions and does not claim full containment. A previously issued JWT may remain acceptable to stateless database verifiers until its expiry, so the application API also checks the live Supabase user and its encrypted session registry on each request. Do not restore the account until the partial state has been reviewed.
- Restoration first clears any remaining local app-session records, then clears the ban with `ban_duration=none`; it does not silently recreate sessions. The customer must sign in again.
- Revoke-all-sessions uses Supabase Auth global sign-out. Local encrypted session rows are removed only after Supabase confirms revocation.
- The platform owner and every account with any row in `executive_visuals.platform_admins` are protected from customer suspension and customer-session controls.
- Every account action requires an eight-character reason; token-like strings, bearer credentials, password/token assignments and six-digit codes are redacted before persistence. Each action writes a durable request/completion/failure event to the private `executive_visuals.financial_admin_audit` ledger via the owner-checked SECURITY DEFINER audit function. No access or refresh tokens are returned to the browser.

## Owner session recovery

The owner security workspace supports adding backup TOTP factors and removing redundant factors only when at least one other verified TOTP factor remains; the last verified factor is protected. Every factor change is durably audited. The owner can explicitly revoke every owner session, including the current browser. This requires AAL2, a same-origin POST, rate limiting and a reason. On success, all owner sessions are revoked, local session records are removed, and the current browser cookies are cleared. The owner must sign in again and complete MFA. As with all Supabase global sign-outs, already-issued JWT access tokens may remain acceptable to stateless database verifiers until expiry; application APIs additionally require a live Supabase user check and an active encrypted app-session record.

## Audit and monitoring

The operations workspace shows durable Supabase audit events alongside local runtime audit events. Durable records identify the actor, event type, subject and timestamp. The owner bootstrap event is recorded in `financial_admin_audit`. MFA enrollment, challenge, verification and denied-admin events are stored in the append-only `owner_security_events` ledger. Both ledgers are visible only to the owner at AAL2 through database RLS; server-side writes use the service-role boundary.

## Existing private-schema lint findings

The Supabase security advisor reports existing RLS-enabled tables without policies in the private `executive_visuals` schema. The authenticated table-grant inventory was checked: only `platform_admins`, `financial_admin_audit` and `owner_security_events` have authenticated SELECT grants, and none has authenticated write privileges. The other RLS-enabled/no-policy tables remain default-deny to authenticated users and service-role-only; do not add broad policies just to silence the informational linter finding.

## Operational safety

- The controls are staging-first and do not change production.
- No user deletion, owner transfer, admin-role assignment, refund, charge, credit adjustment, provider credential disclosure or paid AI execution is exposed through these account controls.
- Account suspension is a reversible Supabase Auth ban; it is not deletion.
- A successful UI action is not claimed unless the Supabase API confirms it.
- Global session revocation is not claimed if Supabase cannot confirm it; local encrypted sessions are retained in that case.
- Provider readiness remains diagnostic. Remote generation still requires its existing explicit approval and budget gates.

## Required staging acceptance

1. Confirm the Render staging service has the owner email, Supabase URL, publishable key, server-side Supabase admin key and `SUPABASE_SESSION_ENCRYPTION_KEY` configured. Never put the server-side key in frontend variables.
2. Sign in as the verified owner, enroll TOTP in Project settings and verify it.
3. Confirm the admin control centre loads only at AAL2.
4. Confirm an ordinary Supabase account receives 403 from every `/api/admin/operations/*` route.
5. Confirm account listing displays ban status without exposing Auth metadata or secrets.
6. Suspend a dedicated disposable test account, confirm Supabase ban state and global session revocation, and confirm the account cannot refresh or sign in.
7. Restore the test account and confirm it must sign in again.
8. Revoke sessions for a second disposable test account and confirm old refresh tokens cannot be reused.
9. Revoke all owner sessions only during a planned test; confirm the current browser is signed out and owner can sign in again with TOTP.
10. Verify durable audit rows for request, completion and failure cases.
11. Verify the staging-only security advisor findings and review all outstanding RLS/no-policy findings separately; do not add broad policies to unrelated tables without checking grants and intended access paths.

No production deployment or production database migration is part of this change.

## Current staging project identity revalidation — 2026-11-29

The historical bootstrap and SQL verification described above were performed against Supabase project ref `bokxljngydmqrmktofwm`. The currently connected Supabase account now lists only project ref `tymqdhwomggtnsjskxuk`; access to the historical `bokxljngydmqrmktofwm` project is denied. The Render service `executive-visuals-pr914-staging` is attached to branch `feat/neon-staging-project-identity-batch-153a-2026-11-28` and its current `SUPABASE_URL` was set to the `tymqdhwomggtnsjskxuk` project.

Therefore the historical owner-role bootstrap, migration application, and RLS test results above MUST NOT be treated as proof for the currently configured Render staging target. Before this PR is rebased, merged, or deployed: verify the target project and schema baseline; apply only reviewed, ordered, idempotent migrations to the confirmed isolated staging project; bootstrap the existing verified owner identity; and rerun the AAL1/AAL2, non-owner denial, append-only audit, suspension/restore, and session-revocation matrix against that exact project. Do not attempt to access or mutate the inaccessible historical project, and do not reuse its owner-row evidence.

## Broader commercial owner controls — implementation boundary

This PR implements owner identity/security and account/session operations. It is not, by itself, a complete commercial billing command centre. Subscription revenue and reconciliation visibility are developed separately (see the owner finance command-centre work); those controls are currently read-only or review-oriented. The following actions require separate audited, idempotent, provider-aware implementation and acceptance before being exposed: time-limited free/trial access grants with hard usage and spend caps; plan and entitlement overrides; credit grants/reversals with source and expiry; Paddle/Pesapal subscription lifecycle operations; provider-confirmed refunds; discounts/coupons; and maker-checker approval for high-risk financial actions. Never implement free access as unlimited generation or bypass existing credit reservation, cost quote, provider budget, and settlement gates.
