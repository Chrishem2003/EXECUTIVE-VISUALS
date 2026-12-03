# Neon workflow assets as provider video inputs

The Neon workflow asset library and the legacy cloud-media asset registry remain separate namespaces. This adapter lets the staging Runway Model Router consume a verified Neon workflow asset without copying its bytes or weakening project authorization.

## Resolution flow

1. The provider source resolver receives the authenticated job owner, project ID and selected asset ID.
2. It looks up the workflow asset with all three identifiers through the durable Neon workflow asset repository.
3. Only a ready record in the exact owner/project scope is mapped to the provider source contract.
4. The adapter signs the existing private object path for a short-lived GET. It never returns a public bucket URL or changes object ACLs.
5. The source resolver checks the signed URL origin and bucket path, requires a valid stored SHA-256 for Neon-backed assets, and requires the signed lookup to preserve the original asset's owner (when present), media type, byte size and checksum. It then streams under a hard byte ceiling and verifies the downloaded bytes against SHA-256 before any provider upload.
6. The media probe and provider adapter receive verified bytes. Existing cloud-media assets remain supported as a fallback when no Neon workflow asset matches.

## Worker lifecycle

The provider registry is constructed before the Neon staging runtime, so the worker passes it a lazy repository proxy. The proxy is bound to `runtime.workflowAssets` after runtime composition and before readiness checks or worker start. No database lookup occurs during provider construction. The dedicated worker uses its own Neon database and storage credentials.

## Boundaries

- The adapter is used for Runway Model Router source preparation; FAL output ingestion and existing private output metadata remain on the existing cloud-media repository.
- Owner, project and asset IDs are always passed together to the Neon repository.
- A Neon repository/database error is not hidden by fallback to the legacy asset namespace.
- The fallback is only used when the exact Neon workflow asset lookup returns no record.
- A malformed, cross-project, quarantined, path-unsafe or checksum-invalid Neon record fails closed.
- Provider submission still requires the existing explicit worker, gateway and remote-execution gates, quote/approval and budget controls.

## Verification

Run `npm run verify:neon-postgres`. The suite covers source repository mapping, private URL signing, fallback behavior, lazy worker binding, project-scope propagation and checksum mismatch rejection.


## Workflow editor integration

The workflow editor merges the Neon workflow asset list into the Runway Model Router source-video and first-frame selectors. Each option is labelled as Neon private or legacy cloud private. Direct Runway models and Luma are intentionally left on their existing cloud-media asset contract until their own provider adapters are wired to the Neon workflow repository. This avoids presenting an asset choice that the selected provider path cannot resolve.


## Integrity binding

Neon-backed source assets are not eligible for provider delivery when their stored SHA-256 is absent or malformed. The signed lookup must describe the same object metadata as the initial authorized lookup (object path, bucket, media type, byte size and checksum); a changed receipt fails before the storage URL is fetched. The downloaded bytes are hashed again and must match the stored digest. This closes the gap where a Neon asset with missing checksum metadata could previously skip the final digest comparison.
