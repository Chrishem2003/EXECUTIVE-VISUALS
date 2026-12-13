#!/usr/bin/env bash
set -euo pipefail

# Prefer the runner's installed FFmpeg. If either executable is missing,
# install the distribution package rather than relying on an expired release asset.
if ! command -v ffmpeg >/dev/null 2>&1 || ! command -v ffprobe >/dev/null 2>&1; then
  if ! command -v apt-get >/dev/null 2>&1; then
    echo "FFmpeg and ffprobe are required, and this runner has no apt-get package manager." >&2
    exit 1
  fi
  sudo apt-get update
  sudo apt-get install --yes --no-install-recommends ffmpeg
fi

command -v ffmpeg
command -v ffprobe
ffmpeg -hide_banner -version
ffprobe -hide_banner -version

# Fail early if the selected build cannot encode a standard H.264 MP4.
ffmpeg -hide_banner -encoders 2>/dev/null | grep -Eq '[[:space:]]libx264[[:space:]]'
ffmpeg -hide_banner -muxers 2>/dev/null | grep -Eq '[[:space:]]mp4[[:space:]]'
