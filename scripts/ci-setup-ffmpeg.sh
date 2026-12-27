#!/usr/bin/env bash
set -euo pipefail

# Pin a release that publishes the Linux x86_64 GPL static archive. Verify the
# archive against the checksum manifest attached to the same immutable release.
release_tag="autobuild-2026-12-26-12-40"
asset_name="ffmpeg-N-130956-g65a7c554fe-linux64-gpl.tar.xz"
checksums_name="checksums.sha256"
expected_build="N-130956-g65a7c554fe"

archive="$RUNNER_TEMP/$asset_name"
checksums="$RUNNER_TEMP/ffmpeg-checksums.sha256"
extract_dir="$RUNNER_TEMP/ev-ffmpeg"
bin_dir="$RUNNER_TEMP/ev-ffmpeg-bin"
release_url="https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/$release_tag"

trap 'rm -f "$archive" "$checksums"' EXIT
mkdir -p "$extract_dir" "$bin_dir"

curl --fail --location --show-error \
  --retry 5 --retry-all-errors --retry-delay 2 \
  --connect-timeout 20 --max-time 120 \
  "$release_url/$checksums_name" --output "$checksums"

expected_sha256="$(awk -v asset="$asset_name" '$2 == asset || $2 == "*" asset {print $1}' "$checksums")"
[[ "$expected_sha256" =~ ^[[:xdigit:]]{64}$ ]] || {
  echo "Pinned FFmpeg release checksum manifest does not contain exactly one valid hash for $asset_name" >&2
  exit 1
}

curl --fail --location --show-error \
  --retry 5 --retry-all-errors --retry-delay 2 \
  --connect-timeout 20 --max-time 600 \
  "$release_url/$asset_name" --output "$archive"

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
[[ "$ffmpeg_build" =~ ^${expected_build}(-[0-9]{8})?$ && "$ffmpeg_build" == "$ffprobe_build" ]] || {
  echo "FFmpeg and FFprobe versions do not match the pinned, verified build" >&2
  printf 'expected: %s\nffmpeg: %s\nffprobe: %s\n' "$expected_build" "$ffmpeg_build" "$ffprobe_build" >&2
  exit 1
}

echo "$bin_dir" >> "$GITHUB_PATH"
