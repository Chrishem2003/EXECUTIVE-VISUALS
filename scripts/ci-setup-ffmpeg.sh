#!/usr/bin/env bash
set -euo pipefail

# Use the signed Ubuntu archive packages supplied by the GitHub-hosted runner.
# The previous FFmpeg-Builds release asset was removed upstream and returned
# HTTP 404. Do not download an unpinned executable from an arbitrary mirror.
sudo apt-get update
sudo apt-get install --yes --no-install-recommends ffmpeg fontconfig fonts-dejavu-core

command -v ffmpeg >/dev/null
command -v ffprobe >/dev/null
ffmpeg -version | head -n 1
ffprobe -version | head -n 1
