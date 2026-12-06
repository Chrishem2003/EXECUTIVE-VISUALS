# Batch 344 — Seedance 2.5 Flash admission and cost reservation

## Purpose

Make the Flash profile a complete, safely gated production option. A model that appears in the selector must also pass the same server-side model allowlist, owner-scoped source-media checks, price calculation and budget reservation as every other paid generation.

## Implemented

- Registers the Flash model in the server video-provider contract.
- Adds Flash to direct cloud enqueue allowlists while preserving the worker, remote-execution, exact-model and provider-credential gates.
- Supports text-to-video, image-to-video and video-to-video enqueue preflight.
- Requires private owner/project-scoped source metadata for video edits and reference-video inputs.
- Probes reference-video dimensions and duration; rejects inputs below 480p and enforces the model's 5-reference limit.
- Enforces 10 reference images and 5 reference audio clips.
- Adds the official Flash credit schedule:
  - Output: 13 credits/second at 480p; 20 credits/second at 720p
  - Input/reference video: 7 credits/second at 480p; 10 credits/second at 720p
  - 52-credit minimum charge
  - 720p is the default profile and the fixed video-to-video output tier
- Separates output-video cost from source/reference-video cost in pricing estimates.
- Reserves a conservative 30-second output ceiling for automatic Flash extend mode; edit mode uses the server-probed source duration.
- Adds focused tests for pricing, allowlist enforcement, private reference probes, image/audio reference limits and source-video cost reservation.

## Safety boundaries

- Missing exact model pricing fails closed.
- Client-supplied input/reference-video durations are rejected; the server derives billable duration from private asset probes.
- Unsupported resolutions, MOV output, draft mode and unimplemented extra reference collections for Flash video-to-video remain rejected.
- This batch does not add Flash to any deployed environment allowlist or enable provider spending.

## Pricing evidence

Runway's published developer pricing and model-input documentation:
- https://docs.dev.runwayml.com/guides/pricing/
- https://docs.dev.runwayml.com/assets/inputs/

The pricing estimate is a preflight reservation ceiling, not a provider invoice. Final settlement still requires the authoritative task-level billing resolver.
