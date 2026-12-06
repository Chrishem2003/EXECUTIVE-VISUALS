# Batch 329 — Private reference-asset integrity in production preflight

## Problem

The Series Producer already lets teams bind private image assets to characters, locations, props and other Story Bible records. The continuity preflight previously checked structural links but did not include the selected private project's live asset catalogue. A structurally linked shot could therefore appear continuity-passed even when its reference was missing, was not an image, or belonged to another project.

## Change

The production preflight now accepts an explicit asset-catalogue evidence envelope:

- `assetCatalogueAvailable` is true only after the selected project's asset catalogue has loaded successfully.
- `projectId` identifies the exact selected private project.
- `assets` contains only the minimal ID, media type and project identity fields needed for validation.

The Series Producer supplies these values from its already-loaded private cloud workspace. No new API, storage bucket, migration or provider integration is introduced.

## Gate behavior

- Valid image references in the selected project can support a continuity pass.
- Missing references, non-image references and cross-project references block continuity.
- Existing references remain review-only when the private asset catalogue is unavailable.
- No references do not fabricate an asset-verification claim.
- Existing story-bible binding warnings and blockers remain in force.

## Tests

Four new cases cover verified project images, missing/non-image/cross-project references, unavailable catalogues and empty reference sets. The existing `verify:series-production-preflight` script already includes the expanded suite.

## Safety

This remains a planning and evidence check. It does not move or delete assets, change access permissions, upload to third-party providers, submit generation jobs, reserve credits, render media or publish output.
