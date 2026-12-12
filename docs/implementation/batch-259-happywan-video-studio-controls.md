# Batch 259 — HappyWan controls in the customer Video Studio

## Customer-facing implementation

The primary Video Studio now exposes the HappyWan capabilities that were previously reachable only through the workflow canvas:

- HappyWan and HappyWan Prime enable the native-audio toggle.
- Source-video workflows expose the three documented modes: reference, edit and extend.
- Private project media pickers support up to 50 image references, 10 audio references, and 9 additional video references for video-to-video reference mode.
- Edit mode disables output duration and additional video references; the server uses the probed source duration. Extend mode requires an output duration and disables all references.
- A single first-frame image is mutually exclusive with typed reference collections, matching Runway's keyframe/reference input rules.
- Rights attestation is required when source or reference media is selected.
- HappyWan's cost-preview action calls the governed cloud quote endpoint. It uses server-probed private media metadata and shows the non-billable provider estimate; it does not submit a provider task or reserve customer credits.
- The existing owner approval, quote expiry, exact request hash, durable worker and private output path remain the only execution route.

## Safety

- All asset selections are IDs from the active project asset library. Browser-provided duration values are not treated as authoritative.
- No public asset URLs, provider task submissions, live generations, storage writes, customer-credit reservations, migrations, deployments or production changes are performed by the UI.
- HappyWan quote creation remains owner-only and fails closed if the project, media probes, provider configuration or pricing evidence is unavailable.

## Verification

- Exact-head GitHub Actions must pass before merge.
- The operator should verify text/reference generation, first-frame generation, video-to-video reference, edit and extend states in the isolated staging workspace.
- A paid staging generation is a separate owner-approved acceptance action with an explicit spend ceiling; it is not part of CI.
