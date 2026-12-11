# Batch 236 — bind every transformation authorization to its selected adapter

## Change

The Neon transformation worker now parses the durable job input before starting the guarded executor, verifies that the selected adapter exists in the allowlisted runtime registry, and builds one canonical authorization context containing owner, project, job, job type, adapter and operation.

That context is reused for:
- initial execution;
- provider submit, poll and download;
- private input preparation and output publication;
- visual QA and actual-cost reconciliation;
- customer-credit settlement.

The provider submit operation still requires both the general owner/project authorization and the independent provider-submit authorization. No permission is inferred from another operation.

## Regression coverage

- Assert every successful operation receives the exact owner/project/job/type and selected adapter identity.
- Deny each downstream operation in turn (poll, download, QA, actual-cost evidence, private publication and customer settlement) and assert that the denied action and all subsequent side effects do not run.
- Reject a job that selects an adapter not present in the authorized registry before any provider call.

## Safety

Source and disposable test fixtures only. All remote-execution gates remain default-off. No provider calls, hosted storage/database writes, migrations, secret or environment changes, billing mutations, paid infrastructure, deployment, restart, production change, merge or deletion.
