# Cloud Timeline Revision Impact API — Batch 302

**Status:** Implemented as a read-only authenticated preview endpoint; draft PR for review.

## Endpoint

`POST /api/cloud/timelines/:timelineId/revision-impact`

The caller must be authenticated by the existing server middleware. The endpoint:
- resolves the saved timeline using the verified owner identity;
- checks project read authorization using the existing cloud asset authorizer;
- requires an exact positive `expectedRevision` and rejects stale timeline revisions with HTTP 409;
- derives source-asset, shot, audio, caption, timeline-clip, render-segment and delivery dependencies from the saved timeline;
- verifies every referenced asset exists and belongs to the same project;
- returns the deterministic Batch 301 impact graph and the available artifact IDs.

## Request

```json
{
  "expectedRevision": 2,
  "requestId": "revision-preview-1",
  "changeRequest": "Replace the product label.",
  "changedArtifactIds": ["shot:clip-1"],
  "operation": "local-edit"
}
```

The source revision is taken from the database-loaded timeline, never from the request body. Provider edit capability remains unknown unless a future server-side adapter resolves it from a current, trusted capability contract. Unknown therefore remains blocked.

## Boundaries

- Read-only; no timeline update, approval mutation, provider call, quote, credit reservation or job enqueue.
- Uses existing project authorization, cloud timeline repository and private asset service.
- Caps preview input at 450 timeline clips and uses bounded render dependency groups.
- Missing or cross-project assets block the preview.
- Requires fresh preflight and explicit approval before any future execution.

## Verification

`npm run verify:cloud-timeline-revision-impact` runs the cloud timeline API tests, including authorization, stale revision, dependency discovery and no-write assertions.
