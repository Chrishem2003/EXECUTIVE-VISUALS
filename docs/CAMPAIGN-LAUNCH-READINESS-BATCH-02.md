# Campaign launch readiness — Batch 02

Adds a deterministic pre-flight checklist to the Campaign Factory delivery pack.

## Checks
- Valid channel deliverables exist.
- Campaign copy audit blockers, substantiation warnings and advisory notes are visible.
- HTTPS tracking links cover each channel/template deliverable.
- Rights, claims, accessibility and platform-policy review is explicitly assigned to a human.
- Authorized human approval remains mandatory.

## Safety
This is an advisory checklist only. It does not publish, schedule, submit provider jobs, spend credits, approve claims or verify legal rights. It cannot mark a campaign as approved for publication. Tracking-link coverage is not analytics data or proof of conversions.

## Verification
- `npm run verify:campaign-launch-readiness`
- `npm run typecheck`
- `npm run build`
- Full pull-request CI on the exact head SHA.
