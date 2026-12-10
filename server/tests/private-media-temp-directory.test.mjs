import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withPrivateMediaTempDirectory } from "../private-media-temp-directory.mjs";

test("private media temporary work returns only after its directory is removed", async () => {
  let removed = null;
  const value = await withPrivateMediaTempDirectory({
    prefix: "ev-temp-test-",
    work: async directory => {
      return { result: "verified", directory };
    },
    rmImpl: async (directory, options) => {
      removed = directory;
      await rm(directory, options);
    }
  });
  assert.equal(value.result, "verified");
  assert.equal(removed, value.directory);
});

test("cleanup failure is explicit and preserves the primary media-processing error", async () => {
  let directory = null;
  const primary = Object.assign(new Error("FFprobe failed"), { code: "VIDEO_INPUT_ASSET_PROBE_FAILED" });
  await assert.rejects(
    () => withPrivateMediaTempDirectory({
      prefix: "ev-temp-test-",
      mkdtempImpl: async template => {
        directory = await mkdtemp(template);
        return directory;
      },
      work: async () => { throw primary; },
      rmImpl: async () => { throw Object.assign(new Error("access denied"), { code: "EACCES" }); }
    }),
    error => {
      assert.equal(error.code, "VIDEO_PRIVATE_TEMP_CLEANUP_FAILED");
      assert.equal(error.retryable, false);
      assert.equal(error.cause, primary);
      assert.equal(error.primaryError, primary);
      assert.equal(error.cleanupReceipt.attempted, true);
      assert.equal(error.cleanupReceipt.completed, false);
      assert.equal(error.cleanupReceipt.primaryErrorCode, "VIDEO_INPUT_ASSET_PROBE_FAILED");
      assert.equal(error.cleanupReceipt.cleanupErrorCode, "EACCES");
      assert.equal(error.message.includes(directory), false);
      return true;
    }
  );
  await rm(directory, { recursive: true, force: true });
});

test("cleanup failure is quarantinable even when the media operation itself succeeded", async () => {
  let directory = null;
  await assert.rejects(
    () => withPrivateMediaTempDirectory({
      prefix: "ev-temp-test-",
      mkdtempImpl: async template => {
        directory = await mkdtemp(template);
        return directory;
      },
      work: async () => "media result",
      rmImpl: async () => { throw Object.assign(new Error("busy"), { code: "EBUSY" }); }
    }),
    error => error.code === "VIDEO_PRIVATE_TEMP_CLEANUP_FAILED" &&
      error.cleanupReceipt.completed === false &&
      error.primaryError === undefined
  );
  await rm(directory, { recursive: true, force: true });
});
