# Batch 345 — Seedance 2.5 Flash Video Studio integration

## Purpose

Connect the already-governed Seedance 2.5 Flash server model to the customer-facing Video Studio and workflow model/operation policies without widening provider execution permissions.

## Delivered

- Adds Seedance 2.5 Flash to the workflow model catalogue.
- Exposes only the supported generation and source-video transformation operations; does not incorrectly expose Seedance 2.5's 1080p draft-enhancement workflow.
- Enables the native-audio toggle for Flash.
- Adds model-specific Video Studio controls: 4–30 second duration, 15,000-character prompt ceiling, 480p/720p output, and supported aspect-ratio presets.
- Connects Flash source-video operations to the same private project asset selector, rights confirmation and server-side media probing used by the existing Seedance workflow.
- Supports reference, extend and edit modes. Extend may reserve an automatic duration; edit uses source duration. Ratio/resolution controls are disabled for modes that preserve source geometry.
- Includes policy, operation and UI request-mapping tests in the focused video workflow verification command.

## Provider constraints

Runway's current input guide documents Flash at 480p/720p, 4–30 seconds, up to 15,000 prompt characters, 10 image references, 5 video references and 5 audio references. Video-to-video reserves one video slot for the source clip; source/reference videos must be at least 480p. Reference, extend and edit modes are supported. Draft, 1080p and 4K are not supported.

The Video Studio does not expose unsupported draft enhancement, extra reference collections for Flash video-to-video, MOV output selection or 1080p/4K. The server remains authoritative for all asset ownership, input limits, price calculation and credit reservation.

## Safety

This is a user-interface and workflow-policy integration only. It does not enable the provider in any hosted environment, add credentials, approve provider spending, deploy production code or apply a database migration. Server-side exact-model allowlisting, remote execution gates, project-owner budget approval and private-media verification remain mandatory.

## Evidence

- https://docs.dev.runwayml.com/assets/inputs/
- https://docs.dev.runwayml.com/changelog/
- https://docs.dev.runwayml.com/guides/models/
