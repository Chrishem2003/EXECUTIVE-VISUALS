#!/usr/bin/env bash
set -euo pipefail

# Pinned to the final November 2026 monthly build. FFmpeg-Builds retains the final build of each month for two years.
# The release asset digest is published by the upstream GitHub Releases API; keep the archive checksum and version identity paired.
release_tag="autobuild-2026-11-30-12-45"
asset_name="ffmpeg-N-129410-g7deb6639f9-linux64-gpl.tar.xz"
expected_sha256="d6f0959892078e58b7e1c7f90c00a8385c69bbcbfbce7a26f53892523ab972d7"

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
grep -Fq "N-129410-g7deb6639f9" <<< "$ffmpeg_version"
grep -Fq "N-128790-g9bee1e603c" <<< "$ffprobe_version"
echo "$bin_dir" >> "$GITHUB_PATH"
