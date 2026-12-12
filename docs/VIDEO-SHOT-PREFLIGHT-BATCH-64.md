# Batch 64 — Provider-aware video shot preflight

## Scope

Adds an authenticated, non-billable dry-run endpoint at `POST /api/video-shot-preflight`.

## Checks performed

For each planned shot, preflight validates:

- Non-empty bounded prompt.
- Configured video provider is ready (including server-side remote opt-in).
- Requested provider matches the configured provider.
- Exact model is present in the provider's supported model catalog.
- Duration is within the selected model's supported range and the platform's 1–30 second shot bound.
- Aspect ratio and resolution are explicitly supported by the model.
- Reference image count is bounded and supported by the model.

## Price and approval behavior

- The complete production quote is calculated only from a current, source-attributed pricing record for the exact provider/model.
- Missing, expired or mismatched pricing produces `pricing_unverified`; no rate is guessed or substituted.
- Technical success plus verified pricing produces `ready_for_approval`, not automatic submission.
- The response always includes `requestsSubmitted: false`. A separate explicit budget approval and generation submission are still required.
- The endpoint is authenticated and rate limited.

## Validation

`npm run verify:video-shot-preflight` covers valid readiness, model and capability mismatches, disabled providers, unavailable pricing, malformed prompts and shot-count boundaries. The verification is included in the main build gate.

## Luma Ray 3.2 edit source and pricing safety — Batch 297

The current Luma Agents API contract allows video-edit sources up to 18 seconds and says edit output duration matches the source. The published API edit rate card, however, lists only 5-second and 10-second prices. Therefore the quote tier must cover the verified source duration: sources up to 5 seconds use the 5-second tier; sources over 5 and up to 10 seconds use the 10-second tier; sources over 10 seconds are blocked until Luma publishes an applicable price. This avoids quoting an 18-second output at a 5- or 10-second rate.

Private edit sources are probed with FFprobe before any provider file upload. The worker rejects missing/invalid duration or frame metadata, source duration beyond the provider's 18-second technical limit, and source duration beyond the approved quote tier. Edit keyframe indexes are checked against the actual decoded source frame count, not a fixed 24fps × 5s/10s generation grid.

Official references:
- https://docs.agents.lumalabs.ai/api/resources/generations/methods/create/
- https://docs.agents.lumalabs.ai/guides/pricing/
- https://docs.agents.lumalabs.ai/guides/faq/

## Neon approved-shot outcome and private-asset lineage — Batch 298

The atomic Neon approval enqueue RPC already creates one `video.generate` job per approved shot. The provider-aware worker's existing `video.generate` queue contract is therefore correct; no alternate job type or worker-side approval lookup is required.

The missing lifecycle was after enqueue: the approval-shot ledger stored the job ID but did not persist processing/terminal state, provider task receipt, private output asset IDs, actual spend evidence or storyboard-shot linkage.

Migration `0028_video_approval_shot_lifecycle.sql` adds these fields and a SECURITY DEFINER trigger on durable job status transitions. It also backfills already-linked jobs and their existing output receipts before enabling the trigger, so existing completed approvals are not reset to an empty queued state. The trigger verifies the job's owner, project, approval request hash, per-shot request hash, provider/model and linked job ID before updating the matching shot. It runs in the same database transaction as the job status/output update, so a successful worker finalization cannot leave the job terminal while its approval-shot receipt remains stale.

The trigger stores only private asset IDs and provider/cost evidence, never provider download URLs. Parent approval status is derived from all shot outcomes: completed, partial, failed or cancelled. Blocked/needs-input shots remain visible for recovery instead of being misreported as completed.

The API's owner/project-scoped approval read now joins the immutable snapshot to the persisted shot receipts and exposes `shotIndex`, `jobId`, `status`, `storyboardShotId`, `providerTaskId`, `outputAssetIds`, actual cost/credits, evidence reference and timestamps. The authenticated API now exposes these receipts at `GET /api/neon-staging/video-production-approvals/:approvalId`, with project read authorization and rate limiting. This provides a durable handoff for the storyboard/timeline layer to attach the exact private output to the originating shot. The private video output ingestor also stamps the immutable approval ID, shot index, approval/request hashes and optional storyboard-shot ID into each newly registered private asset's metadata, so the existing storyboard matcher can identify the exact shot without relying on provider URLs. Video Studio now refreshes the owner-authorized shot receipts after job completion and can fall back to the receipt's private asset IDs for older assets whose metadata predates this lineage stamp; when a provider returns variants, the timeline uses output index zero as the deterministic primary and keeps the alternatives in the asset library.

The staging PostgreSQL acceptance script exercises queued → processing → succeeded, verifies atomic shot and parent completion, and checks that the API can read the private asset receipt without direct table access. The migration is source-controlled only; it has not been applied to staging or production.
