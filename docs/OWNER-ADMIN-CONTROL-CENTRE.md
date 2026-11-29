# Executive Visuals owner control centre

## Scope in this staging batch

- Owner-only administrator access remains bound to the exact verified Supabase email configured in server environment variable `PLATFORM_OWNER_EMAIL`.
- Every administrator API continues to require Supabase AAL2. Mutating account-access and session-revocation actions additionally require an MFA-authenticated `auth_time` within ten minutes and an exact same-origin request.
- The account directory exposes only bounded account metadata and an explicit access state. It never returns password hashes, provider tokens, MFA secrets or service credentials.
- The owner can suspend or restore a non-owner account. Every change requires a 3–500 character reason, is written to `audit_events`, and is applied by the server.
- Suspended accounts are denied at the authentication boundary. Existing server-managed browser sessions are deleted; Supabase global sign-out is requested using the target user's stored access token. The response reports whether Supabase confirmed refresh-token revocation.
- The owner can revoke all of their own app sessions. The app deletes its local session records, requests Supabase global sign-out, records the event and clears the current browser cookie. The owner must sign in and complete MFA again.
- The owner cannot suspend their own account through the account-management action.

## Important token behavior

Supabase access tokens are JWTs and cannot be proactively invalidated before their expiry. Global sign-out revokes refresh tokens and removes sessions, while already-issued access JWTs may remain valid until their short expiry. The application therefore also removes its own server-managed session records and checks the account suspension ledger on every authenticated request. Keep the Supabase JWT lifetime appropriately short for the security requirements of the deployment.

## Database and RLS boundary

The application control-plane records currently use the application's SQLite database. Supabase Auth supplies identity, MFA and JWT assurance; these SQLite tables are not Supabase Postgres tables, so Supabase RLS policies cannot be attached to them. Any future Supabase Postgres table exposed to authenticated clients must have RLS enabled, with restrictive AAL2 policies for privileged data and authorization derived from trusted claims or server-owned records—not user-editable metadata. The service-role key must remain server-only.

## Staging verification

Run the focused tests:

```sh
node --test server/tests/admin-operations.test.mjs server/tests/supabase-session-store.test.mjs server/tests/owner-admin-security.test.mjs server/tests/supabase-mfa-auth.test.mjs
```

Then run the full server suite, TypeScript check and production build. On isolated staging, verify:
1. Owner AAL1 and all non-owner accounts receive 403 from administrator APIs.
2. Owner AAL2 can load the account directory.
3. Owner account suspension is rejected; a non-owner suspension succeeds only with a valid reason.
4. A suspended user's next app request is denied and server-managed sessions are removed.
5. Restoring access does not resurrect deleted sessions; the customer must sign in again.
6. Owner-wide session revocation clears the current cookie, invalidates server-managed sessions and requires fresh sign-in/MFA.
7. Audit records exist for denied admin access, account suspension/restoration, MFA enrollment/challenges/verification and owner session revocation.

This batch does not enable paid provider calls, alter billing entitlements, deploy production, or change production Supabase/Render configuration.
