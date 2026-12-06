# Batch 324 — Tenant-scoped PostgreSQL project membership

## Outcome

The isolated PostgreSQL project/workspace API now supports team membership reads and owner-controlled role changes. The staging pilot UI exposes the same operations for existing authenticated accounts.

## API

- `GET /api/core-postgres/projects/:projectId/members` — list members visible to the authenticated project member.
- `POST /api/core-postgres/projects/:projectId/members` — add an existing account as editor, reviewer or viewer.
- `PATCH /api/core-postgres/projects/:projectId/members/:memberId` — change an existing member's role.
- `DELETE /api/core-postgres/projects/:projectId/members/:memberId` — remove project membership without deleting the account.

The repository executes all operations inside transaction-local actor contexts. PostgreSQL RLS remains the authority: only project owners can add, change or remove memberships. Editors, reviewers and viewers can read the member list but cannot manage membership. Foreign-key failures do not disclose account details; duplicate membership returns a conflict.

## Pilot UI

Cloud Projects now displays the member list, accepts an existing Supabase account ID, and supports role updates/removal. The UI explicitly states that this staging pilot does not send email invitations or create accounts. Real invitation delivery and account discovery remain a separate workflow requiring a verified email provider and account lookup policy.

## Safety

- No owner role can be granted through the membership API.
- Membership removal does not delete the user's account or affect other projects.
- Tenant checks remain enforced by RLS, not by client-supplied role claims.
- The pilot is hidden unless the isolated PostgreSQL feature flag is enabled.
- No production project routing, auth configuration, secrets, database, billing or provider spend changed.

## Verification

- API unit tests cover list/add/update/remove, invalid roles, duplicate members, unknown accounts, inaccessible projects and permission failures. Live PostgreSQL integration tests verify the append-only audit sequence for member addition, role change and removal.
- Disposable PostgreSQL 17 integration tests cover live RLS membership permissions.
- Pilot UI contract tests cover the staging-only controls and explicit no-email-invite boundary.
- Full typecheck/build and all product/server verification batches.
