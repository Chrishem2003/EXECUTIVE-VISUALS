# Batch 279 — refresh pinned FFmpeg CI artifact

The canonical workflow feature branch inherited a FFmpeg release asset pin that returned HTTP 404. This prevented media verification jobs from reaching application tests.

## Change

Refresh the pinned Linux x86_64 GPL FFmpeg release to:

- Release: `autobuild-2026-12-10-15-30`
- Asset: `ffmpeg-N-129786-g3166f4523b-linux64-gpl.tar.xz`
- SHA-256: `4bd90c592de2086bc3f4181c56980654fae69b003904c944acae4eb04662e5e8`
- Expected binary revision: `N-129786-g3166f4523b`

The script continues to verify the archive digest and both binary revisions before adding the tools to CI PATH. It now logs the verified binary versions and gives explicit errors for revision mismatches.

## Safety

CI setup script and documentation only. No application runtime, database, provider, billing, secrets, deployment or production changes.
