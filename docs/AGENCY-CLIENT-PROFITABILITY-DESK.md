# Agency Client Engagement & Profitability Desk

**Status:** Implemented on the focused feature branch; CI and staging acceptance are pending.

## Customer problem

Independent creators and agencies need to manage the commercial side of production alongside creative delivery. A creative project alone does not show who the client is, what was agreed, what is due, how much has been collected, whether production is over budget, or how many revision rounds remain.

## Included

The Campaign Factory now includes a project-scoped Client Engagement Desk with:

- Client and engagement identity, optional contact email, delivery due date and scope notes.
- Quoted fee, planned production budget, actual costs and paid-to-date tracking.
- Engagement stage and invoice-status tracking.
- Deliverable register with channel, due date, status and included/used revision counts.
- Per-engagement estimated gross margin, margin percentage, outstanding balance, production budget headroom/overrun and remaining revision allowance.
- Portfolio rollups grouped by currency. Different currencies are never added together.
- Project workspace persistence through the existing versioned `/api/projects/:id/workspace` contract and owner/editor authorization.
- Bounded validation for record count, amounts, currency, dates, deliverables, states and revision limits.

## Financial definitions

- **Estimated margin:** quoted fee minus actual costs entered by the user.
- **Outstanding:** max(quoted fee minus paid to date, zero).
- **Budget overrun:** max(actual costs minus planned production budget, zero).
- These are internal tracking figures, not reconciled accounting or bank data.

## Explicit non-goals

This is not an invoice generator, payment processor, accounting ledger, signed contract, tax engine or bank reconciliation system. It does not send emails, contact clients, create payment requests or move money. No client-facing share link or external portal is created. Client records are visible only to users who can access the underlying project under its existing permissions.

## Verification

- `npm run verify:agency-engagements`
- `node --test server/tests/workspace-documents.test.mjs` (existing workspace sanitizer tests)
- `npm run typecheck`
- `npm run build`
- Full required pull-request CI on the exact head SHA.

## Next steps

1. Staging acceptance with separate owner/editor/viewer accounts and cross-project isolation checks.
2. Client portal with expiring/revocable links and exact-revision approvals (separate security design).
3. Change orders, time entries, invoice issuance and payment-provider reconciliation only after their respective financial and legal controls are specified and tested.
