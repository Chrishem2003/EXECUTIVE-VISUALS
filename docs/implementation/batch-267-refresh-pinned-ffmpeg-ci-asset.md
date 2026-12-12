# Batch 267 — refresh the pinned FFmpeg CI artifact

## Finding

The Batch 265 exact-head Quality matrix failed before project tests began because `scripts/ci-setup-ffmpeg.sh` received repeated HTTP 404 responses for its pinned December 4 FFmpeg release asset. The failure was shared by the build and product-verification matrix jobs, so it did not provide a verdict on the Aleph 2.0 code.

## Change

Refresh the static Linux x86_64 GPL FFmpeg pin to the December 10, 2026 official FFmpeg-Builds release:
- Release: `autobuild-2026-12-10-15-30`
- Asset: `ffmpeg-N-129786-g3166f4523b-linux64-gpl.tar.xz`
- SHA-256: `4bd90c592de2086bc3f4181c56980654fae69b003904c944acae4eb04662e5e8`
- Expected ffmpeg/ffprobe build revision: `N-129786-g3166f4523b`

The digest was read from the official GitHub release asset metadata. The script continues to verify the downloaded archive digest and exact binary revision before exposing the tools to CI.

## Verification

The PR's exact-head CI must demonstrate the release asset can be downloaded, the digest matches, both binaries are present and version-checked, and the complete product verification matrix proceeds beyond setup.

## Safety

CI script and documentation only. No application runtime, provider, billing, database, migration, secret, deployment or production changes.
