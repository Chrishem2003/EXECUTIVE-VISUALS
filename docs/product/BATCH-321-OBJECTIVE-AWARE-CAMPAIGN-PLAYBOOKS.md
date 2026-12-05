# Batch 321 — Objective-aware campaign creative playbooks

## Customer outcome

Campaign Factory now asks for the business objective before generating its multi-format creative matrix. It applies a distinct angle priority, primary measurement readout, strategy hypothesis and review guardrails for each objective.

## Supported objectives

- Brand awareness — distinctive creative, brand recall and qualified reach.
- Product launch — explain what is new, demonstrate the differentiator and handle first-buyer hesitation.
- Consideration — product demonstration, fit and evidence-led explanation.
- Direct response — problem/solution and objection handling, with contribution profit included in the commercial readout.
- Retargeting — answer a buyer hesitation while requiring consented audience data and incrementality-aware evaluation.

## Implementation

- Added a deterministic objective playbook registry.
- Added objective-specific creative angle ordering to the existing campaign matrix.
- Added a Campaign Factory objective selector and strategic hypothesis / primary KPI readout.
- Added objective-specific guardrails to the production review notes.
- Added tests for all five objectives, direct-response economics, retargeting privacy and invalid-objective fallback.
- No additional provider, queue, database table, migration, paid API or ad-account connection.

## Commercial and safety rules

The selected KPI is a planning recommendation, not a promise of results. Reach, clicks and ROAS are not contribution profit. Actual performance must come from imported platform evidence. Retargeting must use consented, policy-compliant audience data and should use holdouts or incrementality evidence where available. The planner remains a planning-only workflow: no provider jobs, credits, media renders or campaign publishing occur.

## Acceptance

- Unit tests for every objective.
- Existing campaign matrix and delivery tests.
- Typecheck and full build.
- Full product verification CI.
- Staging browser acceptance before any mainline merge or production promotion.
