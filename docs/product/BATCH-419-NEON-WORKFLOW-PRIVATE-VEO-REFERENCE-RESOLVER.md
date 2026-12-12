# Batch 419 — wire private Veo reference images into Neon workflow execution

## Finding

Batch 417 introduced a byte-integrity-checked Neon reference-image resolver and connected it to the legacy provider worker. The durable Neon workflow runtime exposed a separate `workflowGoogleVeoAdapterOptions` composition point, but did not automatically bind that resolver to its workflow asset repository and private object storage. Consequently, reference-image workflows could be configured in the UI but fail closed at execution unless an application caller supplied an extra resolver callback.

## Implementation

- Add a workflow-specific resolver composition over the canonical Neon workflow asset repository and Neon Object Storage signer.
- Resolve each image using the exact owner, project and asset IDs.
- Require the persisted object path to begin with the exact owner/project/asset prefix before signing.
- Generate a short-lived signed read URL using the existing private storage signer.
- Reuse the shared streaming size, content-type and SHA-256 verification before converting bytes to Veo's base64 reference-image contract.
- Automatically inject this resolver into the durable workflow Veo adapter when private storage is configured.
- Preserve explicitly supplied resolver callbacks for controlled integration tests and custom storage boundaries.
- Keep text-only Veo composition available when no private storage is configured; reference-image requests remain fail-closed without a resolver.
- Add tests for owner/project-scoped repository lookups, signed URL creation, path traversal rejection and the shared integrity verifier.
- Make the UI source-contract assertion independent of regex escaping while retaining its deduplication check.

## Safety

No production migration, deployment, provider generation, customer charge, credential change or paid infrastructure activation. The change uses existing Neon staging asset metadata and private storage; no public asset URL is introduced.

## Provider reference

Google Veo 3.1 supports up to three subject reference images, represented in the REST request as `instances[].referenceImages[]` with base64 bytes, MIME type and `referenceType: "asset"`. The official documentation also specifies the model-scoped Vertex AI long-running operation and polling contract:
https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/video/generate-videos-from-references
