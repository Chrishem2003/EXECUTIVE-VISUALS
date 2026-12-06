# Batch 323 — Client-safe agency project handoff

## Customer outcome

Agency operators can export a clean, printable handoff for an individual client engagement from the Campaign Factory client engagement desk. The downloaded HTML report can be opened in a browser and printed or saved as PDF.

## Included fields

- Client and engagement names
- Client contact email, when supplied
- Project scope summary
- Engagement stage and target delivery date
- Deliverable name, channel, target date and review status
- Revision allowance, revisions used and remaining revisions
- Report generation date and project coordination notes

## Deliberate privacy boundary

The client handoff is a separate projection, not a serialization of the internal engagement record. It does not expose currency, quoted fee, production budget, actual costs, paid-to-date, invoice status, estimated margin, outstanding balances or internal agency action-plan data.

All user-controlled strings are HTML-escaped before insertion into the document. The report uses responsive styling and a print stylesheet; the print action is local to the downloaded document. Exporting does not email the client, publish a link, issue an invoice, verify payment, or change project records.

## Verification

Run:

```sh
npm run verify:agency-client-handoff
npm run typecheck
npm run build
```

The focused tests cover the client-safe field projection, financial-field exclusion, HTML injection escaping, empty deliverable lists and invalid report timestamps.

## Release boundary

This is a project-scoped export capability. It requires no database migration, provider credentials, paid infrastructure or production configuration change. It remains part of the Batch 321–323 release candidate until exact-head CI and staging acceptance are complete.
