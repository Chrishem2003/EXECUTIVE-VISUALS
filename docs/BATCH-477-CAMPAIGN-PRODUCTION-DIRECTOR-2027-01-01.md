# Batch 477 — Campaign-to-Production Director

Date: 2027-01-01
Branch: `feat/batch-477-campaign-production-director-2027-01-01`
Base: Batch 476 / PR #1903
Status: Draft PR; exact-head verification pending.

## Objective

Connect persistent campaign intelligence to the existing Creative Director storyboard compiler. The campaign workspace now has an explicit action to build and persist a timed production blueprint from a campaign's current brief and its exact pinned approved Creative DNA version.

## Delivered

- New `compileCampaignProductionBlueprint` adapter reuses the existing deterministic Creative Intent and six-beat storyboard compilers rather than introducing a second storyboard system.
- Produces a 30-second, six-scene timed storyboard with individual shot prompts, camera/framing/movement direction, sound direction, negative prompts and proof guardrails.
- Carries pinned brand identity into a continuity sheet: voice, palette, messaging pillars, restrictions and cross-scene identity locks.
- Adds shot-level and scene-level quality checks, plus a final review checklist covering evidence, rights, platform requirements and exact storyboard approval.
- Adds authenticated project-scoped `POST /api/core-postgres/projects/:projectId/campaigns/:campaignId/production-blueprint` and GET retrieval.
- Persists the blueprint in the existing campaign intelligence workspace document; no schema migration.
- Uses the exact pinned Creative DNA version and digest. Workspace revision conflicts are rejected. Repeated compilation with unchanged inputs is idempotent.
- Adds a Build storyboard action to campaign cards and displays the persisted scene/shot readiness summary.
- Adds compiler, API, replay, brand-lineage and UI contract tests to the campaign verification command.

## Production boundary

This is a deterministic planning and persistence operation. It does not call a model or provider, submit a generation job, reserve or deduct credits, alter budgets, publish content or access advertising accounts. A generated blueprint remains `draft_for_human_review`; production still requires human review, rights clearance and a fresh server-priced provider quote followed by explicit customer approval.

The default runtime is 30 seconds because campaign records do not currently capture an approved runtime. The blueprint is an editable starting point, not an instruction to generate automatically. Missing audience, product, offer, CTA, evidence or brand details remain visible review blockers.

## Verification

Run `npm run verify:campaign-experiment-plan` and the repository's normal typecheck/build/product quality workflows on the exact implementation head. No production deployment or merge is part of this batch.
