# Batch 290 — repair the pinned FFmpeg CI artifact

## Finding

PR #1569's Quality Checks run failed before application tests began. The `Install pinned FFmpeg static build` step repeatedly received HTTP 404 for the November 26 release asset. The cloud-video and asset-publication PostgreSQL integration jobs in the same run passed.

## Change

Refresh the CI-only Linux x86_64 GPL FFmpeg pin to the December 10 release:

- Release: `autobuild-2026-12-10-15-30`
- Asset: `ffmpeg-N-129786-g3166f4523b-linux64-gpl.tar.xz`
- SHA-256: `4bd90c592de2086bc3f4181c56980654fae69b003904c944acae4eb04662e5e8`
- Expected FFmpeg and FFprobe revision: `N-129786-g3166f4523b`

The script verifies the archive checksum and both executable revisions before adding them to CI PATH. It logs the exact installed binaries and fails with an explicit mismatch error.

## Verification

The exact-head PR workflow must rerun after this change. This is a repair to the CI dependency pin, not evidence that the full application test suite passed.

## Safety

CI setup script and documentation only. No application runtime, database, provider, billing, credentials, deployments or production changes.