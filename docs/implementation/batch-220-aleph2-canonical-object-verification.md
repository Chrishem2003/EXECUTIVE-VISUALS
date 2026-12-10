# Batch 220 — verify canonical Aleph 2.0 workflow objects

## Defect

The Aleph 2.0 dependency factory required the canonical Neon storage `verifyObject` operation but did not call it during workflow-asset publication. It could therefore register a workflow asset after an upload without proving that the canonical object could be read back with the expected bytes and content type.

## Change

- Read-before-write checks the canonical workflow object using the expected byte size, SHA-256 and MIME type.
- A matching pre-existing object is reused without another upload.
- A conflicting pre-existing object fails closed; publication does not overwrite it or register a workflow asset.
- An existing workflow-asset record whose canonical object is missing fails closed and is not silently recreated.
- A missing object is uploaded once, then read back and verified before workflow-asset registration.
- Non-404 storage verification failures block publication. A post-upload read-back failure or receipt mismatch also blocks registration.
- Workflow-asset registration and the existing provenance checks remain after successful object verification.

## Regression coverage

- The normal publication fixture now models a missing object, upload, and successful read-back.
- The test asserts both verification calls and the exact size/hash/MIME expectation.
- A seeded conflicting object test proves there is no upload and no workflow registration when a different SHA-256 already occupies the canonical key.

## Scope and safety

Source, tests and documentation only. No live Neon storage requests, provider calls, database writes, migrations, staging changes, secrets, deployments, merges, billing changes or production changes. The Aleph 2.0 worker remains default-off. Live staging acceptance and any provider spend remain separately gated by issue #994 and require explicit approval.
