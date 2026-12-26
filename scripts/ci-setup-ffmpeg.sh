#!/usr/bin/env bash
set -euo pipefail

# FFmpeg-Builds' versioned asset URL returned HTTP 404 in CI even though the
# release was listed. Use an immutable upstream release asset, and pin its exact
# published SHA-256 so a changed upstream artifact fails closed until reviewed.
release_tag="autobuild-2026-12-24-14-01"
asset_name="ffmpeg-N-130659-g2e805fa820-linux64-gpl.tar.xz"
expected_sha256="dbd32e923aa6ff0b811efe31cf69afbf70b17ab41cf2586a4a422059a24b566d"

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
ffmpeg_version="$("$bin_dir/ffmpeg" -version | head -n 1)"
ffprobe_version="$("$bin_dir/ffprobe" -version | head -n 1)"
ffmpeg_build="${ffmpeg_version#ffmpeg version }"
ffmpeg_build="${ffmpeg_build%% *}"
ffprobe_build="${ffprobe_version#ffprobe version }"
ffprobe_build="${ffprobe_build%% *}"
[[ "$ffmpeg_build" =~ ^N-[0-9]+-g[0-9a-f]+(-[0-9]{8})?$ && "$ffmpeg_build" == "$ffprobe_build" ]] || {
  echo "FFmpeg and FFprobe versions are missing or do not match the verified build" >&2
  printf 'ffmpeg: %s\nffprobe: %s\n' "$ffmpeg_build" "$ffprobe_build" >&2
  exit 1
}
echo "$bin_dir" >> "$GITHUB_PATH"
