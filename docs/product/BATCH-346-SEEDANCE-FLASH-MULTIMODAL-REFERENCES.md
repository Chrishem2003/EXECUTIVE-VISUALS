# Batch 346 — Seedance Flash multimodal private references

## Purpose

Expose the documented Seedance 2.5 Flash image, video and audio reference inputs in Video Studio, while keeping the worker's currently supported combinations explicit.

## Delivered

- Adds private project asset selectors for up to 10 image references, 5 video references and 5 audio references.
- Uses the same cloud project asset inventory as the source-video selector; no public URLs or arbitrary client-supplied media are accepted.
- Passes selected asset IDs through the immutable workflow contract and durable cloud approval snapshot.
- Requires explicit rights confirmation whenever any source or reference media is attached.
- Selects reference-audio mode when reference audio assets are attached; otherwise preserves the native generated-audio toggle.
- Adds client-side selection validation for duplicate roles, count limits and first-frame slot accounting.
- Extends the direct Runway workflow contract to retain and validate Flash reference collections before quote/approval.
- Keeps extra reference collections hidden and cleared for Flash video-to-video because the current worker explicitly rejects those combinations.
- Keeps reference-video inputs limited to Flash text-to-video, where the enqueue path probes owner/project-scoped private media and derives billable duration from bytes.
- Adds focused policy and workflow contract tests.

## Safety

The browser only submits private asset IDs. The server remains authoritative for ownership, project scope, media probing, reference limits, source duration, input pricing and budget reservation. This batch does not enable provider execution, add secrets, make provider calls, deploy, or apply database migrations.

## Evidence

Runway documents Flash support for 10 image references, 5 video references and 5 audio clips, with reference-video media probed and source/reference videos at least 480p. Flash video-to-video reserves a video slot for the source. The UI intentionally withholds additional references for that operation until the worker implements and verifies the combination.

- https://docs.dev.runwayml.com/assets/inputs/
- https://docs.dev.runwayml.com/changelog/
