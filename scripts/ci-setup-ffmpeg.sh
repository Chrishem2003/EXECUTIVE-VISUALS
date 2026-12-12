#!/usr/bin/env bash
set -euo pipefail

# Pinned FFmpeg-Builds release asset. The immutable SHA-256 digest prevents a
# mutable "latest" tag from silently changing the executable used in CI.
release_tag="autobuild-2026-12-10-15-30"
asset_name="ffmpeg-N-129786-g3166f4523b-linux64-gpl.tar.xz"
expected_sha256="4bd90c592de2086bc3f4181c56980654fae69b003904c944acae4eb04662e5e8"

archive="$RUNNER_TEMP/$asset_name"
extract_dir="$RUNNER_TEMP/ev-ffmpeg"
bin_dir="$RUNNER_TEMP/ev-ffmpeg-bin"
url="https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/$release_tag/$asset_name"
trap 'rm -f "$archive"' EXIT

mkdir -p "$extract_dir" "$bin_dir"
curl --fail --location --show-error \
  --retry 5 --retry-all-errors --retry-delay 2 \
  --connect-timeout 20 --max-time 600 \
  "$url" --output "$archive"

printf '%s  %s\n' "$expected_sha256" "$archive" | sha256sum --check --strict || {
  echo "FFmpeg archive SHA-256 verification failed" >&2
  exit 1
}

tar -xJf "$archive" -C "$extract_dir"
ffmpeg_source="$(find "$extract_dir" -type f -path '*/bin/ffmpeg' -print -quit)"
ffprobe_source="$(find "$extract_dir" -type f -path '*/bin/ffprobe' -print -quit)"
[[ -n "$ffmpeg_source" && -n "$ffprobe_source" ]] || {
  echo "Pinned FFmpeg archive did not contain both ffmpeg and ffprobe binaries" >&2
  exit 1
}

install -m 0755 "$ffmpeg_source" "$bin_dir/ffmpeg"
install -m 0755 "$ffprobe_source" "$bin_dir/ffprobe"
ffmpeg_version="$("$bin_dir/ffmpeg" -version)"
ffprobe_version="$("$bin_dir/ffprobe" -version)"
ffmpeg_version_id="$(sed -n '1s/^ffmpeg version //p' <<< "$ffmpeg_version" | awk '{print $1}')"
ffprobe_version_id="$(sed -n '1s/^ffprobe version //p' <<< "$ffprobe_version" | awk '{print $1}')"
[[ -n "$ffmpeg_version_id" && "$ffmpeg_version_id" == "$ffprobe_version_id" ]] || {
  echo "Pinned FFmpeg and FFprobe builds do not match" >&2
  exit 1
}
echo "$bin_dir" >> "$GITHUB_PATH"
