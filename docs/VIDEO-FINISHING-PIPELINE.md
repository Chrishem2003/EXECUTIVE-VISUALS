# Checkpointed video finishing plans

The finishing-plan compiler is a provider-neutral orchestration boundary for edit and post-production chains. It does not submit provider requests or make an adapter appear available.

## Stage contract

Supported stage kinds are ordered as follows:

1. `edit` — edit an existing source clip.
2. `upscale` — increase output resolution.
3. `frame-rate` — change or interpolate output frame rate.
4. `audio` — isolate, dub, replace or add audio.
5. `hdr` — convert dynamic range; this must be the terminal stage.

A stage declares an explicit provider/model, estimate, reservation ceiling and optional JSON settings. The compiler rejects out-of-order stages, duplicate identifiers, unsupported currency, missing source SHA-256, reservations below estimates and total reservations above the approved budget.

## Immutable plan and stage identity

The compiler canonicalizes the source and stage settings and hashes the immutable plan with SHA-256. Every stage receives a deterministic idempotency key:

`video-finish:<plan-id>:<revision>:<stage-id>`

The source is bound by asset ID, owner, project, SHA-256 and duration. Each later stage consumes the prior stage checkpoint rather than a caller-supplied URL.

## Checkpoint and recovery rules

A stage is complete only when its receipt contains:
- the same immutable plan hash and stage idempotency key;
- a provider task identity;
- a private output asset identity and SHA-256 digest;
- non-negative actual cost and an evidence reference;
- a confirmed usage-settlement marker.

The resume resolver starts at the first missing stage and supplies the previous private output asset and digest. It returns the next attempt number and attempt-scoped idempotency key for an eligible retry. It blocks:
- unknown stages, duplicate attempt numbers or gaps in sequential attempt history;
- receipts for another plan revision;
- gaps where a later stage exists without its predecessor;
- unresolved provider tasks (which must be reconciled before resubmission);
- failed attempts without settled usage and explicit failure evidence;
- reused provider-task, actual-cost or failure-evidence identities;
- actual spend above the approved budget.

A failed stage may be retried only after its provider task and actual usage are reconciled. Each attempt has a monotonically increasing attempt number and a distinct attempt idempotency key under the stable logical stage key. Every failed attempt's settled cost is retained and accumulated against both the stage reservation and plan budget. Provider task IDs, cost-evidence IDs and failure-evidence IDs cannot be reused across attempts. Gaps, duplicate attempts, retries after success, and unresolved attempts are blocked. Previously successful stages are never replayed just because a later stage failed.

## Billing boundary

Each stage reserves its approved maximum before provider execution. The provider's realized usage is reconciled after completion; unused reservation is released by the financial ledger. This planner only validates and carries estimates/reservation limits and receipts. The existing durable billing adapter must perform reservation, settlement and release; a plan estimate is never actual-cost evidence.

## Provider API evidence

Runway's official [video edit and finishing API guide](https://dev.runwayml.com/learn/edit-and-finish-video-api) describes editing existing clips separately from finishing operations, per-step task outputs and checkpointing to avoid rerunning successful paid steps. Its [pricing guide](https://docs.dev.runwayml.com/guides/pricing/) documents provider-specific cost units and maximum-cost reservation/refund behavior for applicable requests.

## Verification

Run `npm run verify:capabilities`. It includes the capability-atlas parity check, mixed-media capability tests and the video-finishing plan tests.

## Explicit limitations

This compiler is not a Runway API adapter, media transcoder, job queue, database repository or billing ledger. Provider-specific duration/format limits, live pricing, authorization, private-object publication, actual-cost reconciliation and staging acceptance remain separate required gates.
