# Batch 291 — fence video workflow approval resume

## Finding

The shared durable workflow API had a gap: its approval route resumed any waiting node through the generic Neon execution application. The lower-level HTTP adapter already rejected `video.generate` approval because the video quote/reservation/settlement transaction is not yet connected to that generic resume path. The Supabase/Neon API route did not apply the same guard.

## Change

- Resolve the exact waiting node from the immutable run snapshot.
- Return `NEON_VIDEO_WORKFLOW_RESUME_NOT_READY` for `video.generate` checkpoints.
- Do not call the generic Neon approval/resume application for those checkpoints.
- Preserve the existing generic durable approval path for non-video approval nodes.
- Add regression coverage proving the video node cannot enqueue/resume without the quote transaction.

## Verification

Exact-head Quality, Neon workflow execution integration, Financial Intelligence and Billing self-service checks are required. This source change does not claim provider execution, staging acceptance or billing acceptance.

## Safety

Fail-closed API and test change on the canonical Supabase/Neon feature branch. No database writes, migrations, provider calls, credits, billing mutations, deployment, production changes or paid infrastructure.