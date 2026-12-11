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
    if (primaryError) {
      Object.defineProperty(failure, "primaryError", {
        value: primaryError, enumerable: false, configurable: false, writable: false
      });
    }
    // Do not attach the raw filesystem error: its message/stack may contain
    // the private temporary path. The bounded error code is in the receipt.
    throw failure;
  }

  if (primaryError) throw primaryError;
  return value;
}

/**
 * Appends only non-sensitive cleanup receipt fields to a durable quarantine
 * message. The actual temporary path and media metadata are never included.
 */
export function privateMediaCleanupReceiptSuffix(error) {
  const receipt = error?.cleanupReceipt;
  if (error?.code !== "VIDEO_PRIVATE_TEMP_CLEANUP_FAILED" ||
      receipt?.version !== "private-media-temp-cleanup-v1" ||
      !/^[a-f0-9]{64}$/.test(String(receipt.directoryFingerprint || ""))) {
    return "";
  }
  const cleanupCode = /^[A-Z0-9_]{1,64}$/.test(String(receipt.cleanupErrorCode || ""))
    ? receipt.cleanupErrorCode : "UNKNOWN";
  const primaryCode = /^[A-Z0-9_]{1,64}$/.test(String(receipt.primaryErrorCode || ""))
    ? receipt.primaryErrorCode : "NONE";
  return " [private-media-cleanup=" + receipt.directoryFingerprint +
    "; cleanup-code=" + cleanupCode + "; primary-code=" + primaryCode + "]";
}
