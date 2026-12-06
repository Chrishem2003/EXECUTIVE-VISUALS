# Batch 355 — Integrated Seedance and PostgreSQL pilot acceptance

## Integrated scope

This branch consolidates the verified feature stack for the next staging acceptance cycle:

- Batch 339–340: approved OTIO conform planning and Series Producer review workspace.
- Batch 341: PostgreSQL approval ledger and audited approval lifecycle.
- Batch 349–350: full Seedance 2.5 video-to-video profile and reference-count pricing guards.
- Batch 351: multimodal video-to-video references and correct 480p draft ratios.
- Batch 354: feature-gated PostgreSQL pilot workspace and owner-controlled membership UI.

## Acceptance gates

1. CI must pass on this exact integration head.
2. OTIO approval-to-persistence remains a separate outstanding integration requirement; an approval record is not a completed timeline revision.
3. PostgreSQL pilot UI remains disabled unless the explicit server health gate is enabled.
4. Provider generation remains behind remote-execution opt-in, budget reservation, task reconciliation, private output ingestion and actual-cost settlement.
5. No production database migration, production data copy, provider spending, paid infrastructure or deployment is authorized by this PR.

## Staging-only status

The branch is intended for isolated staging acceptance after merge. It does not itself enable production rollout or alter the production Render service.
