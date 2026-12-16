# Batch 461 — Ray 3.2 multi-keyframe directing in Video Studio

Expose the existing owner-scoped Luma Files and quote adapters in Video Studio:
- Add/remove up to 16 private image anchors, each with a 24-fps output-frame index.
- Sort anchors by frame index; reject duplicate assets, duplicate indexes and out-of-range indexes.
- Keep multi-keyframe mode mutually exclusive with the single reference/start-frame field.
- Use private project asset IDs only; server resolves owner/project scope and provider file IDs.
- Preserve the existing exact quote, human approval and credit reservation path. The UI never calls the provider directly.

The Luma Agents API generation guide documents 1–64 API keyframes and matching image/index arrays. Luma's product API overview describes a 16-keyframe directing experience. The customer UI uses the product-facing 16-anchor limit; the adapter retains its broader API limit of 64.

Acceptance: UI contract test, owner-scoped asset resolution, ordered frame indexes, no direct provider submission, exact-head CI. No hosted migration, production deployment, paid provider call or new infrastructure.
