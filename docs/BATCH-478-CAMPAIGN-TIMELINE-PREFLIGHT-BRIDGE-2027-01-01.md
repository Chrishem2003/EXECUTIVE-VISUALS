# Batch 478 — Campaign timeline and provider preflight bridge

Date: 2027-01-01
Branch: `feat/batch-478-campaign-timeline-and-preflight-bridge-2027-01-01`
Base: Batch 477 / PR #1904
Status: Draft PR; exact-head verification pending.

## Objective

Move the persisted campaign production blueprint into the existing editable timeline workspace and expose the existing non-billable provider/model/pricing readiness check directly from the campaign card.

## Delivered

- Adds a typed adapter from campaign blueprint scenes and shots into the existing frame-accurate storyboard-to-timeline compiler.
- Preserves campaign, blueprint, Creative DNA version/digest, scene and shot lineage in timeline metadata and the editable storyboard plan.
- Creates a new timeline with picture, sound-design and caption tracks, frame-accurate planned shot blocks and scene markers. Planned shots have no media asset and cannot be mistaken for playable footage.
- Adds authenticated, project-scoped GET/POST `production-timeline` campaign actions. Timeline snapshots are stored in the existing project workspace document with revision checks; existing timelines are not overwritten.
- Replays an unchanged timeline creation idempotently. A changed blueprint creates a new timeline snapshot rather than replacing the prior timeline.
- Adds a campaign-card action that opens the saved timeline in the existing cloud timeline workspace. The current timeline is persisted before switching workspaces. The workspace returns its actual cloud timeline ID, which is bound back to the campaign record. Timeline loading is retry-safe: an existing timeline with matching campaign/blueprint/input-digest lineage is opened rather than duplicated, including recovery after a partial client failure.
- Adds a campaign-card provider-readiness dry run that uses the server's configured video provider/model and current pricing catalog. It requires an explicit rights-clearance confirmation, checks all shots (1–12), and reports only the server's returned readiness and quote.
- Adds compiler, API, idempotency, workspace-role/revision and UI contract tests to the campaign quality gate.

## Production and financial boundaries

- Timeline creation is a planning/editing operation only. No video/image/audio generation, provider submission, job queue insertion, render or publication occurs.
- Provider preflight is non-billable and never reserves or deducts credits.
- An estimate is shown only when the existing preflight service can verify current source-attributed pricing for the exact configured provider/model. Missing or stale pricing remains unverified; no rate is inferred.
- Rights checkbox confirmation is a user assertion, not legal verification. It does not replace asset-level rights review or human approval.
- Existing timeline and campaign records are preserved. No schema migration or infrastructure change.

## Verification

Run `npm run verify:campaign-experiment-plan`, TypeScript typecheck, production build and the repository's full product CI on the exact implementation head. No production deployment or merge is part of this batch.
