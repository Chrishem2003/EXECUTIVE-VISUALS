import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const script = await readFile(new URL("../ci-setup-ffmpeg.sh", import.meta.url), "utf8");

test("CI pins a retained monthly Linux FFmpeg build and its published SHA-256 digest", () => {
  assert.match(script, /release_tag="autobuild-2026-11-30-12-45"/);
  assert.match(script, /asset_name="ffmpeg-N-129410-g7deb6639f9-linux64-gpl\.tar\.xz"/);
  assert.match(script, /expected_sha256="d6f0959892078e58b7e1c7f90c00a8385c69bbcbfbce7a26f53892523ab972d7"/);
  assert.match(script, /sha256sum --check --strict/);
  assert.match(script, /curl --fail --location --show-error/);
  assert.match(script, /--retry 5 --retry-all-errors --retry-delay 2/);
  assert.match(script, /--connect-timeout 20 --max-time 600/);
  assert.match(script, /N-129410-g7deb6639f9/);
  assert.match(script, /install -m 0755 "\$ffmpeg_source" "\$bin_dir\/ffmpeg"/);
  assert.match(script, /install -m 0755 "\$ffprobe_source" "\$bin_dir\/ffprobe"/);
  assert.match(script, /echo "\$bin_dir" >> "\$GITHUB_PATH"/);
  assert.doesNotMatch(script, /master-latest|latest-linux64/);
});
