# Batch 166 — Owner account controls, session revocation and MFA recovery

This batch extends the owner administration workspace on the isolated staging branch. It does not enable billing, customer checkout, remote video execution, or production deployment.

## Security boundary

- All administrator routes are gated by the verified platform-owner identity and an AAL2 Supabase session.
- Destructive account actions and authenticator removal additionally require recent owner re-authentication.
- Mutations require same-origin checks, bounded rate limits, and a meaningful audit reason.
- The configured owner and every account carrying a platform-admin role are protected from customer-account suspension and revocation.
- Server-side Supabase credentials remain in Render environment variables. They are never returned to the browser or written to logs.
- New `sb_secret_*` keys are sent in the `apikey` header only. Legacy JWT `service_role` keys retain Bearer compatibility.

## Account administration

The owner workspace reads the Supabase Auth account directory and joins it with application usage metadata. Account actions are:

- **Suspend:** applies a long-duration Supabase Auth ban, then attempts global session revocation.
- **Restore:** clears local session rows and lifts the Auth ban; the customer must sign in again.
- **Revoke sessions:** refreshes an expired stored session where possible, requests global Supabase sign-out, and only then removes local encrypted session records.

A suspension that succeeds while remote global session revocation cannot be confirmed is returned as an explicit partial state. Local app sessions are invalidated, the ban remains active, and the UI must not claim full containment or silently restore the account.

## Session inventory and audit

- Session inventory exposes account, creation and expiry metadata only.
- Access tokens, refresh tokens and token hashes are not returned by the inventory API.
- Encrypted session material is available only inside the server-side revocation service.
- Financial-admin audit and owner-security events are combined into a durable owner audit feed.
- Audit records are append-only in the Supabase staging database.

## Authenticator management

- Owners can enroll and verify TOTP factors.
- A factor can only be removed after current AAL2 verification.
- The last verified TOTP factor cannot be removed; another verified factor must exist first.
- Enrollment, challenge, verification and removal outcomes are recorded in the owner security ledger.

## Staging acceptance checklist

- [ ] Owner Auth account exists and email is verified.
- [ ] Owner completes TOTP enrollment and reaches AAL2.
- [ ] Ordinary customer cannot read account directory, session inventory or audit records.
- [ ] Ordinary customer cannot suspend, restore or revoke any account.
- [ ] Owner cannot suspend or revoke the owner account or another platform administrator.
- [ ] Owner can suspend a test customer and the Auth ban is confirmed.
- [ ] Owner can revoke a test customer's sessions; local session rows are removed only after remote confirmation.
- [ ] A simulated remote-revocation failure reports partial suspension and leaves the ban active.
- [ ] Owner can restore a test customer; the customer must reauthenticate.
- [ ] Session inventory contains no token material.
- [ ] Last verified TOTP factor removal is rejected.
- [ ] A second verified factor can be removed without removing the final factor.
- [ ] Every successful and failed security action is visible in the durable audit feed.

Live account actions remain blocked until the new staging Supabase server secret key is correctly configured. No production or customer data is modified by this batch.
