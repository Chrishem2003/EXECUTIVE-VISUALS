# Batch 239 — enforce provider task receipts at the transformation executor boundary

## Change

Adds defense in depth after the provider adapter has returned:
- The executor requires every poll receipt to match the exact persisted provider task ID, provider and model selected by the approved transformation plan.
- The executor requires every downloaded private-output receipt to carry the same task/provider/model identity before visual QA, cost settlement or publication.
- Identity mismatches fail closed with a dedicated error that the Neon transformation worker quarantines for operator reconciliation.

## Regression coverage

- Reject a poll receipt with a different task ID, provider or model before download.
- Reject a private-output receipt with a different provider task ID before visual QA or publication.
- Keep the successful path bound to the exact provider task and selected adapter.

## Safety

Source, tests and documentation only. No provider requests, hosted database/storage writes, migrations, secrets/environment changes, billing mutations, paid infrastructure, deployment, restart, production changes, merge or deletion.
