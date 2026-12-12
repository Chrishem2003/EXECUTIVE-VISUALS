# Batch 401 — HeyGen avatar and voice consent resolver

## Implemented
- Add a reusable consent resolver backed by the existing `identity-consent.mjs` policy.
- Require canonical owner/project scope from the persisted job, never from workflow-supplied metadata.
- Resolve identity profiles, private source images and voice profiles through explicit persistence callbacks.
- Require each resolved record to belong to the same owner and project and reject deleted/revoked records.
- Enforce separate likeness/face-animation and voice scopes, evidence references and unexpired consent.
- Verify the selected HeyGen avatar/look IDs and voice ID match the authorized profile records.
- Require Avatar IV source images to be ready, private, project-owned image assets.
- Wire the built-in resolver into `createHeyGenAvatarVideoAdapter`; explicit `authorizeAvatar` injection remains supported for existing deployments.

## Persistence contract
The resolver deliberately accepts three authoritative repository functions:
- `resolveIdentityProfile({ownerId, projectId, avatarId, referenceLookId, imageAssetId, operation, requiredApiEngine})`
- `resolvePrivateAsset({assetId, ownerId, projectId})`
- `resolveVoiceProfile({voiceId, ownerId, projectId})`

Each callback must read the canonical persistence layer and return owner/project identifiers, record state, stable IDs and the consent object consumed by the shared identity policy. Workflow JSON is not an authorization source.

## Release gate
No provider requests are made by these changes. Existing HeyGen provider and remote-execution gates remain default-off. The persistence callbacks must be bound to the authoritative Neon/Supabase repositories and tested against isolated staging records before enabling remote avatar generation. No consent evidence, real-person profile, credential or production data is created by this batch.

## Verification
Tests cover Avatar IV and Avatar V identity selection, separate identity and voice scopes, expiry, missing scopes, cross-tenant records, private image readiness and adapter integration.
