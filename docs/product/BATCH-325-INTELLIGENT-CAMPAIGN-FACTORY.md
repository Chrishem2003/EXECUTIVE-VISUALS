# Batch 325 — Intelligent Campaign Factory

## Purpose

Turn a structured product brief into three differentiated creative directions that can move into the existing campaign format compiler and timeline review workflow.

## Included

- Bounded brief input: product/service, audience, objective, offer, CTA, differentiators and tone.
- Three distinct creative routes: problem/payoff, product proof/demo and creator-led story.
- Each route includes a hook, ordered story beats, closing CTA and recommended existing campaign formats.
- Evidence-aware review against the timeline's saved brand kit approved claims.
- Unverified differentiators are clearly surfaced for substantiation; the planner does not invent proof or certify claims.
- Required brand disclosures are surfaced with the saved plan.
- Timeline editor form and saved campaign concept cards.
- Undo-aware timeline persistence and focused test command `npm run test:campaign-brief-planner`.
- Campaign format variants inherit the plan through the existing timeline variant metadata copy behavior.

## Execution and safety boundaries

The planner is deterministic scaffolding, not a generative model or a performance predictor. It does not call providers, submit generation jobs, reserve credits, create campaign format timelines, publish ads or render exports. Existing format compilation remains an explicit separate action. Human review, substantiation and platform-specific disclosure checks remain required.

No migrations, paid infrastructure, production deployment or automatic publication.
