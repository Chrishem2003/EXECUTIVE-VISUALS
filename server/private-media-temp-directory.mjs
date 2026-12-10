import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Runs private media work in a unique temporary directory and makes cleanup
 * failure an explicit, non-retryable quarantine condition. Never expose the
 * temporary path in an error or receipt.
 */
export async function withPrivateMediaTempDirectory({
  prefix = "ev-private-media-",
  tempRoot = tmpdir(),
  mkdtempImpl = mkdtemp,
  rmImpl = rm,
  work
} = {}) {
  if (typeof prefix !== "string" || !/^[a-z0-9-]{1,48}$/i.test(prefix) ||
      typeof tempRoot !== "string" || !tempRoot ||
      typeof mkdtempImpl !== "function" || typeof rmImpl !== "function" ||
      typeof work !== "function") {
    throw new TypeError("Private media temporary-directory configuration is invalid.");
  }

  const directory = await mkdtempImpl(join(tempRoot, prefix + "XXXXXX"));
  const directoryFingerprint = createHash("sha256").update(directory).digest("hex");
  let value;
  let primaryError = null;

  try {
    value = await work(directory);
  } catch (error) {
    primaryError = error;
  }

  try {
    await rmImpl(directory, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 });
  } catch (cleanupError) {
    const failure = new Error(
      "Private media temporary data could not be removed; worker execution is quarantined.",
      { cause: primaryError || cleanupError }
    );
    failure.code = "VIDEO_PRIVATE_TEMP_CLEANUP_FAILED";
    failure.retryable = false;
    failure.cleanupReceipt = Object.freeze({
      version: "private-media-temp-cleanup-v1",
      directoryFingerprint,
      attempted: true,
      completed: false,
      primaryErrorCode: typeof primaryError?.code === "string" ? primaryError.code : null,
      cleanupErrorCode: typeof cleanupError?.code === "string" ? cleanupError.code : "UNKNOWN"
    });
    if (primaryError) failure.primaryError = primaryError;
    failure.cleanupError = cleanupError;
    throw failure;
  }

  if (primaryError) throw primaryError;
  return value;
}
