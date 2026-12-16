# Batch 455 — project-scoped Quality Gate source selection

## Objective

Make the Quality Gate node usable with an existing private project asset without requiring users to hand-edit JSON, while preserving connected workflow inputs.

## Implemented

- Adds a project-scoped source asset selector to the Quality Gate inspector.
- Lists only assets in the active project whose media type is audio or video.
- Supports two explicit source modes: select a private project asset, or leave the selector empty and consume the connected Media input.
- Validates the selected asset against the currently loaded project asset list before saving the node configuration.
- Removes a stale explicit sourceAssetId when the user chooses connected-media mode, so a previous selection cannot silently override the graph edge.
- Keeps server-side tenant ownership, readiness and media-type checks authoritative; UI filtering is not an authorization boundary.
- Adds regression coverage for asset filtering, connected-input fallback and stale-selection removal.

## Safety

No upload, provider call, storage mutation, database migration, credit settlement, staging restart, production deployment or infrastructure change. Asset IDs are only referenced; the adapter still re-authorizes every source in the claimed owner/project scope at execution time.

## Verification

The extended neon-workflow-quality-ui-contract.test.mjs remains included in both Neon workflow execution and node-parity CI commands. Exact-head CI, typecheck and build are required.
