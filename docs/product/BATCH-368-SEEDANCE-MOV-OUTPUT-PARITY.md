# Batch 368 — Seedance MP4/MOV output parity

## Customer capability

Video Studio now offers an output-container choice for Runway Seedance 2.5 and Seedance 2.5 Flash:

- MP4 for broad playback and delivery compatibility
- MOV for editing, grading and compositing workflows

The MOV option is enabled only when a supported Seedance model is selected. Switching to a model without verified MOV support resets the choice to MP4. Draft previews remain MP4.

## Implementation

- Text-to-video, image-to-video and video-to-video payload builders accept MOV only for the two verified Seedance model IDs.
- The durable Runway adapter forwards the selected output container on all three operations.
- Flash's former MP4-only rejection is removed; its documented MOV support is now available.
- The private output ingestor accepts `video/quicktime` and safely infers QuickTime when the provider/CDN sends `application/octet-stream` for an explicitly requested MOV; it validates the container/streams with FFprobe and records the private asset with `.mov` extension and QuickTime MIME. A conflicting MP4 MIME response is rejected.
- Pricing accepts MOV for both Seedance profiles at the same published per-second rates as MP4; no unsupported surcharge is introduced.
- Invalid formats and MOV requests on other models fail closed.

## Verification

- Gateway tests cover text, image and video-to-video MOV payloads and unsupported-model/draft guards.
- Durable adapter tests verify MOV survives through text, image and private-source video edits.
- Pricing tests assert MOV has identical Seedance Flash credits and USD estimate.
- Private ingestion tests verify QuickTime output is registered as a private `video/quicktime` asset.
- A Video Studio UI regression gate verifies model-aware option enablement, submission wiring and MP4-only draft behavior.

## Provider references

- Runway Dev model and API reference: https://docs.dev.runwayml.com/api/
- Seedance 2.5 Flash changelog: https://docs.dev.runwayml.com/changelog/
- Seedance 2.5 guide: https://dev.runwayml.com/learn/seedance-2-5-api

## Safety

No provider credentials, paid-generation defaults, production environment, database migration, billing ledger or hosted deployment was changed. This enables a user-selected format only after the normal quote and project-owner approval flow.
