# Executive Visuals owner administration security

## Security model

- The application has one platform owner identity configured by the operator with `PLATFORM_OWNER_EMAIL`. Use the owner's verified Supabase email address. Do not put the email in source control.
- Owner identity matching is exact and case-insensitive. A verified email is required.
- Every platform administration endpoint requires a Supabase access token with `aal=aal2`; AAL1/password-only sessions are denied.
- TOTP enrollment, challenge and verification are performed through Supabase Auth using the signed-in owner's session. The server never stores the TOTP shared secret.
- The owner MFA verification endpoint rotates the encrypted server-side session to the AAL2 access/refresh token and records an audit event.
- The AI upscale self-test uses the same owner + AAL2 gate. A legacy test-only email allowlist cannot grant platform administration.
- Mutating MFA endpoints require same-origin requests, rate limits, authenticated owner identity and Supabase verification. MFA QR/setup secrets are returned only to the authenticated owner and marked no-store.
- No role or email supplied in request JSON, URL parameters, browser storage, or project metadata can grant administrator privileges.

## Render staging configuration

Set the following environment variable on the isolated staging service only:

| Name | Value |
|---|---|
| `PLATFORM_OWNER_EMAIL` | The owner's verified Supabase sign-in email |

Keep `ADMIN_EMAILS` unset for the single-owner deployment. Do not set `AI_UPSCALE_ADMIN_EMAILS` as an administrator grant. Existing Supabase URL, publishable key and session encryption key remain server configuration; never expose the Supabase secret/service-role key in browser code.

## Owner setup

1. Confirm the owner email is verified in Supabase Auth.
2. Add `PLATFORM_OWNER_EMAIL` to the staging Render environment and redeploy.
3. Sign in with that exact account.
4. Open Project settings → Secure administrator access.
5. Enroll a TOTP authenticator app, scan the QR code, and verify the current code.
6. Register a second authenticator device where possible and store account recovery codes securely.
7. Refresh the page. The server should report AAL2 and expose the Administrator control centre.

A password-only session remains a normal customer session. If the owner loses the authenticator, do not weaken the gate or add an email-only bypass; recover the account using Supabase's verified recovery process and re-enroll MFA.

## Limits and operational requirements

No system can honestly promise zero vulnerabilities. This design reduces risk through verified owner identity, phishing-resistant MFA preference (TOTP is supported here; passkeys/WebAuthn are a later enhancement), deny-by-default authorization, server-side checks on every admin request, session rotation, same-origin mutations, rate limits, and audit records. Protect the owner's email account and authenticator devices with unique credentials and device security. Keep staging separate from production and review CI/security scans before merging.

## Verification

Run `node --test server/tests/owner-admin-security.test.mjs server/tests/supabase-mfa-auth.test.mjs server/tests/admin-operations.test.mjs`, then the full server test suite and TypeScript build. Verify unauthenticated requests receive 401, non-owner requests receive 403, owner AAL1 requests receive 403, and verified owner AAL2 requests receive 200. Never test by exposing real tokens or TOTP secrets in logs.
