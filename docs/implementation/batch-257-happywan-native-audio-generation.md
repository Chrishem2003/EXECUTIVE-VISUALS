# Batch 257 — integrate HappyWan and HappyWan Prime through the governed Runway video gateway

## Verified provider contract
Runway Dev's official HappyWan API documentation confirms:
- Model IDs `happywan` and `happywan_prime` use the same text-to-video and image-to-video API endpoints.
- Native audio is on by default and can be disabled with `audio: false`.
- Duration is 2–45 seconds.
- Resolutions are selected with the documented pixel `ratio` values for 480p, 720p and 1080p.
- Text-to-video supports up to 50 image references, 10 video references and 10 audio references.
- Image-to-video supports a first frame, first/last keyframes, or reference-image mode; keyframes cannot be mixed with video/audio references.
- Reference video and audio objects require explicit media type fields.

## Implementation
- Adds exact HappyWan and HappyWan Prime model profiles and aspect-ratio mappings.
- Adds native-audio and typed mixed-reference payload construction for text-to-video and image-to-video.
- Routes the model through the existing asynchronous Runway task submission and polling path.
- Adds dated pricing formulas: HappyWan output/input at 5/10/20 credits per second; Prime output at 6.8/14/28 and input at 4.08/8.4/16.8 credits per second.
- Enforces the 45-second clip and 90-second combined input/output limits in pricing.
- Adds gateway, pricing and provider-catalog regression coverage.

## Explicitly not enabled in this batch
HappyWan video-to-video edit/extend is not advertised as an implemented capability here. The durable private-source adapter, edit/extend mode lifecycle, output reconciliation and source-lineage acceptance remain separate work. Models are still subject to the existing server allowlist, credentials, worker readiness and remote-execution gates.

## Safety
No live provider call, paid generation, credit reservation, storage write, hosted migration, secret mutation, service change, deployment, production merge or data mutation was performed.
