# Batch 414 — restrict Veo operation resources and private GCS outputs

## Scope

Adds defense-in-depth validation to the direct Vertex AI Veo 3.1 adapter.

## Behavior

- Accept operation names only in the exact configured resource form:
  `projects/{project}/locations/{location}/operations/{operation-id}`.
- Reject cross-project, cross-region, malformed and non-operation resource names before constructing a polling URL.
- Validate every completed `gs://` output URI against the exact server-configured private output prefix before invoking the signed-URL resolver.
- Reject prefix-sibling paths, empty object names, query/fragment characters, backslashes and dot-segment traversal.
- Keep the existing signed HTTPS output-host allowlist as a second independent boundary.
- Add tests proving invalid operation resources and out-of-prefix output objects are rejected before network polling or URL signing.

## Security and cost boundary

The adapter can only poll the expected project's operation collection and sign objects produced beneath its configured private GCS prefix. This prevents a malformed provider receipt from being used to request signatures for unrelated storage objects.

No IAM policy, bucket ACL, project resource, provider credential or database is changed. No live generation, customer charge, production migration/deployment or paid infrastructure action is performed.

## Provider reference

Google documents Veo generation as a long-running Vertex AI operation and requires a GCS URI when URI delivery is selected:
https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/video/generate-videos-from-text
