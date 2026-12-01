# Runway API usage reconciliation

## Two different Runway ledgers

Runway exposes two different usage systems. They must not be mixed:

- `POST /v1/organization/usage` reports the API project's own usage by UTC day and model. It is available to API projects and supports request-tag filtering and grouping. API credits cost USD $0.01 per credit.
- `GET /v1/organization/webapp/usage` reports per-generation usage from linked Runway web-app workspaces. The endpoint is Enterprise-only and returns HTTP 401 for non-Enterprise projects. Web-app credits and API credits are separate pools.

Executive Visuals must use the API-project ledger for Runway Dev API calls. The Enterprise workspace ledger remains a separate optional integration for web-app workspace chargeback (currently retained for the Veo Enterprise path).

## Per-job attribution

Every Aleph 2.0 generation must be submitted with exactly one non-PII tag:

`X-Runway-Tags: evjob:<durable-job-uuid>`

The tag is derived from the durable job UUID, not from a customer name, email, prompt, or other personal data. The adapter rejects a missing or malformed tag before making the generation request.

The settlement resolver queries `POST /v1/organization/usage` with:
- `startDate` — UTC date of the recorded submission timestamp
- `beforeDate` — exclusive UTC date after the current date
- `tags: [evjob:<job-uuid>]`
- `groupBy: "tag"`

It then checks that the unique tag total and the expected Aleph 2.0 model total reconcile exactly. It records a SHA-256 evidence fingerprint that includes the tag, provider task ID, model, date window, and reported usage totals.

### Important limits

The API usage endpoint reports daily aggregates, not individual task rows or transaction IDs. The unique tag is the per-job correlation mechanism. It must only be used for one provider submission. If a job's tag is reused by multiple submissions, the aggregate can combine those charges; reconciliation must fail or be manually investigated rather than silently treating it as a single task.

Runway says API usage updates hourly. A missing tag or zero/negative net usage is therefore treated as unsettled; customer settlement remains unresolved and the worker must retry later. The resolver does not infer a zero-cost completion from missing usage or a refund. A negative or fully refunded net amount requires a separate authoritative refund record before any zero-net settlement policy can be enabled.

The API usage endpoint supports up to 90 days per query. The resolver rejects older jobs rather than issuing an unsupported request.

## Aleph 2.0 pricing and delivery

Runway publishes Aleph 2.0 at 28 credits per second with a 56-credit minimum. Each credit costs USD $0.01. ProRes and PNG-sequence outputs add 5 credits per second. 10-bit Rec.709 adds 20 credits per second, or 40 credits per second above 4 megapixels.

The preflight quote and submitted request must use the same `outputFormat`. The pricing calculator models `mp4`, `prores`, `png_sequence`, and `sdr_rec709_10bit`. The current private media publisher enables `mp4`, `prores`, and `sdr_rec709_10bit`. PNG-sequence execution is deliberately blocked until archive inspection, frame registration, and companion-audio publication are implemented. ProRes profile selection is validated against the published profiles.

## Required environment configuration

- `RUNWAY_API_USAGE_ENABLED=true` — enables the API-project usage resolver.
- `RUNWAY_API_KEY` or `RUNWAYML_API_SECRET` — server-side API key. Never expose it to the browser.

The Enterprise workspace resolver separately requires `RUNWAY_WORKSPACE_USAGE_ENABLED=true` and an authorized linked Enterprise workspace. Do not set the Enterprise flag as a substitute for API usage reconciliation.

## Operational safety

- Keep remote execution disabled until staging has verified API usage attribution, hourly settlement retry behavior, private output round-trip, tenant isolation, and financial ledger reconciliation.
- Do not settle customer credits from the preflight estimate.
- Do not release a customer reservation if actual provider usage is missing, mismatched, or temporarily unavailable.
- Do not interpret an API usage total as an individual transaction row; retain the granularity label in the evidence record.
- No production secret, paid provider call, migration, or deployment is required for the local test suite.
