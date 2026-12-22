# Creative Assurance Gate — Batch 367

## Purpose

The Campaign Factory now supports a deterministic, explainable preflight against the campaign's pinned approved Creative DNA and user-supplied creative copy and placement metadata. Reports are persisted in the existing actor-scoped PostgreSQL project workspace under `campaignIntelligence.assuranceReports`; no schema migration is introduced.

## Route contract

All routes are scoped to an authenticated project:

- `GET /api/core-postgres/projects/:projectId/campaigns/:campaignId/assurance` — read the campaign's recent reports.
- `POST /api/core-postgres/projects/:projectId/campaigns/:campaignId/assurance` — evaluate supplied copy and placement metadata, then persist a report.

Writes require owner/editor access and the last observed `expectedWorkspaceRevision`. A stale revision returns HTTP 409. Reports are bounded to 100 per campaign, 1,000 per project and 1 MB total persisted report data. Each report includes a SHA-256 fingerprint of the submitted copy and metadata; raw headline, body, disclaimer and CTA text are not retained.

## Inputs

Optional `variantId` and `assetId` must resolve to the selected campaign and its pinned approved Creative DNA asset references. Copy fields (`headline`, `bodyCopy`, `disclaimer`, `cta`) are limited to 4,000 characters each. Claims are limited to 20 entries of 500 characters each.

Optional delivery metadata includes `aspectRatio` (9:16, 1:1, 16:9), `durationSec` (3–180), `width` and `height` (720–16,384). User confirmations include `claimsVerified` and `rightsConfirmed`.

## Rules and outcomes

- `mustInclude` phrases produce warnings when absent.
- `mustAvoid` phrases block when found.
- Configured disclaimers block when missing.
- Campaign primary CTA alignment is checked.
- Declared claims block until the user confirms human verification. Free-text claim extraction is not performed; users must enumerate claims for review.
- Usage rights block until the user confirms rights have been checked.
- Placement dimensions, duration and variant-spec mismatches produce warnings.
- An unapproved source asset or foreign variant is rejected before evaluation.

Outcomes are `blocked`, `review_required`, or `ready_for_human_approval`. The 0–100 score is a deterministic triage score based on check severities, not a probability, quality certification or legal/compliance rating. Assurance history and fingerprints are included in campaign export packs.

## Explicit limitations and safety

This is a rule-based check of supplied text and metadata. It does not inspect image/video/audio pixels, verify factual claims, determine copyright ownership, check trademarks, interpret laws, validate platform policies or certify ad approval. Human review and technical media inspection remain mandatory.

The route does not call providers, generate media, reserve or deduct credits, mutate ad accounts, publish campaigns or authorize production. Existing production resources remain unchanged.
