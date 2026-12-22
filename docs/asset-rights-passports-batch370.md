# Asset Rights Passports — Batch 370

## Purpose

Batch 370 adds a campaign-scoped rights register for approved Creative DNA source assets. It records rights-holder and licence metadata, permitted distribution channels and territories, declared expiry, model/talent release state, restrictions and a reference to the supporting evidence.

## Lifecycle

1. An owner or editor submits a passport for an asset referenced by the campaign's pinned approved Creative DNA version.
2. New passports are always `pending_review`; submission does not certify the licence or clear an asset for use.
3. A different project member with owner or reviewer access independently reviews the record. Self-review is rejected.
4. Approval is blocked when a declared expiry has passed or a required model/talent release remains pending. Rejections require a note.
5. The Creative Assurance Gate checks the latest passport for the selected asset. A missing, pending, rejected, expired or release-incomplete passport blocks the asset-level rights check. A requested channel or territory outside the approved scope blocks assurance.
6. Assurance reports record the passport ID and include the rights fields in their input digest. Campaign export packs include the rights passport register and reviewer decision.

## API

- `GET /api/core-postgres/projects/:projectId/campaigns/:campaignId/rights`
- `POST /api/core-postgres/projects/:projectId/campaigns/:campaignId/rights`
- `POST /api/core-postgres/projects/:projectId/campaigns/:campaignId/rights/:passportId/review`

Rights records are persisted in the existing isolated PostgreSQL project workspace document. Each passport pins the campaign's Creative DNA version and digest. No new database service or migration is introduced.

## Data and validation

- Supported licence labels: owned, licensed, commissioned, public domain, CC0, CC BY, CC BY-SA and other.
- Channel scope is selected from the supported campaign channel vocabulary.
- Territory scope uses unique two-letter country codes.
- Optional expiry must be a valid future date-time at submission and review.
- Evidence references must be at least eight characters. A reference is metadata only: the application does not fetch, inspect or authenticate the referenced contract or release.
- A reviewer approval requires a separate reviewer and an 8-character rationale. It is an accountable human review decision, not a legal certification or automated verification of the evidence. Each passport pins the campaign's Creative DNA version and digest.
- Duplicate submissions are idempotent, including retries after a lost response and a newer workspace revision. New writes still require the current revision.

## Safety boundaries

- Project membership, write roles, reviewer roles and workspace revision checks are enforced server-side.
- A user cannot review their own passport.
- The latest passport governs assurance, so a newer pending or rejected record cannot silently inherit an older approval.
- The rights register does not call generation providers, publish assets, charge credits, reserve budgets or change ad accounts.
- Rights passports do not replace legal review, signed releases, platform policy review, media inspection or C2PA provenance verification.
- No production resources, deployment settings or paid infrastructure are changed.

## Verification

`npm run verify:campaign-rights-passports` runs the campaign intelligence API suite, including independent review, self-review denial, pending-release denial, invalid channel/territory/expiry rejection, assurance channel and territory enforcement, stale retry idempotency and export lineage.
