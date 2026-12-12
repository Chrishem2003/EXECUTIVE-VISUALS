# Batch 324 — Campaign Brand Kit and Advertising Guardrails

## Purpose

Give every campaign timeline a persistent, reviewable brand identity and advertising-claims record before format variants are approved for delivery.

## Included

- Timeline-scoped brand kit with brand name, primary/accent colors, typography guidance, voice, and optional approved logo asset ID.
- Bounded required-disclosure and prohibited-claim lists.
- Evidence notes required for every approved advertising claim.
- Saving a revised kit resets its review status to `needs_review`.
- Timeline workspace panel for editing and reviewing the kit.
- Campaign delivery preflight surfaces brand disclosure and prohibited-claim review obligations.
- Focused tests and a dedicated npm verification script.

## Safety and evidence boundaries

This is a structured brand and editorial guardrail, not an automatic legal-compliance engine, copy classifier, or logo/asset permission verifier. It does not inspect rendered pixels or prove that a disclosure appears in every placement. Human reviewers must verify final copy and placements. Brand warnings do not masquerade as structural rendering errors.

No AI provider calls, credit spending, new storage, migrations, paid infrastructure, production deployment, or automatic publication are introduced.
