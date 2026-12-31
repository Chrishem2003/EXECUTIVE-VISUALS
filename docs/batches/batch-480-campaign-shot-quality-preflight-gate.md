# Batch 480 — Campaign shot-quality production preflight gate

## Objective
Connect the persisted Batch 479 shot-quality audit to the existing campaign production quote preflight so a storyboard cannot bypass a missing, stale or blocking audit.

## Delivered
- Adds a deterministic resolver bound to campaign ID, blueprint ID and exact blueprint input digest.
- Requires a current audit whenever a campaign has a production blueprint.
- Blocks quote preflight when the audit is missing, malformed, unsupported or contains blocking findings.
- Carries the audit status, score and finding counts into the readiness response for customer-visible explanation.
- Keeps warning-only reports eligible for the existing independent reviewer, creative-assurance, rights and provider-pricing gates.
- Preserves legacy campaigns without a production blueprint; the new gate is not retroactively imposed on them.
- Adds focused tests for missing, stale, blocked, warning-only, malformed and legacy cases.

## Safety
- No provider calls, generation jobs, credit reservation/deduction, rendering, publication, migration or infrastructure changes.
- Audit evidence is metadata-only and does not claim to inspect generated pixels or establish legal rights.
- Existing customer, brand, reviewer, rights and quote gates remain authoritative.

## Verification
Run `npm run verify:campaign-shot-quality-audit`, the campaign intelligence verification suite, typecheck, build and exact-head repository CI.
