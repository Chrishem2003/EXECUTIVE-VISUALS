# Batch 357 — Seedance multimodal reference collections in Video Studio

## User-facing gap closed

The durable Runway worker now accepts Seedance 2.5 and Flash multimodal references for source-video edits, but Video Studio still hid the reference panel during video-to-video operations and the workflow contract rejected those assets. This batch connects the UI, client preflight and server request contract to the already-governed durable worker path.

## Delivered

- Shared Seedance reference panel for full Seedance 2.5 and Seedance 2.5 Flash.
- Image, video and audio private-asset selectors remain available for text-to-video and supported video-to-video operations.
- Full Seedance limits: 30 images, 10 video references for text-to-video / 9 additional videos for video-to-video, and 10 audio references.
- Flash limits: 10 images, 5 video references for text-to-video / 4 additional videos for video-to-video, and 5 audio references.
- One video-reference slot is reserved for the source clip in video-to-video.
- First-frame image-to-video remains incompatible with video references.
- Source, first-frame and reference IDs are checked for duplicate role assignment.
- Rights confirmation remains required for source/reference assets.
- Reference audio selects reference-audio mode rather than simultaneously enabling generated audio.
- Provider-neutral request normalization and direct Runway workflow contract now permit the documented Seedance video-to-video reference counts.
- Regression tests cover both profiles, maximum counts, one-over-limit rejection, duplicate source/reference IDs, reference-audio mode and visible UI controls.

## Safety and lifecycle

- The browser submits private project asset IDs only; it never supplies provider URLs.
- Server-side project-scoped resolution, Runway ephemeral upload, media probing, pricing, owner approval, durable queueing, private output ingestion and actual-cost settlement remain authoritative.
- No provider spending, credentials, hosted environment variables, migrations, paid infrastructure or production deployment changed.
- Existing remote execution gates remain unchanged.

## Provider evidence

Official Runway documentation specifies 30 images, 10 video references and 10 audio references for full Seedance 2.5; Flash supports 10 images, 5 videos and 5 audio clips. The video-to-video source occupies one video slot, leaving 9 and 4 additional video references respectively.

- https://docs.dev.runwayml.com/assets/inputs/
- https://help.runwayml.com/hc/en-us/articles/53542207042323-Creating-with-Seedance-2-5

## Release gate

CI and review required before merge. This batch does not enable remote execution or production deployment.
