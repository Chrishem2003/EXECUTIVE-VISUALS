const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const FUTURE_SKEW_MS = 5 * 60 * 1000;

const object = value => value !== null && typeof value === "object" && !Array.isArray(value);

export function validateNeonWorkflowAssetAcceptanceReceipt({
  value,
  endpoint,
  bucket,
  corsOrigin,
  now = Date.now(),
  maxAgeMs = MAX_AGE_MS
} = {}) {
  const rejected = reason => Object.freeze({
    valid: false,
    reason,
    corsPreflightVerified: false,
    conditionalPutVerified: false,
    verifiedAt: null
  });
  if (typeof value !== "string" || !value.trim()) return rejected("WORKFLOW_ASSET_ACCEPTANCE_RECEIPT_MISSING");
  let receipt;
  try { receipt = JSON.parse(value); } catch { return rejected("WORKFLOW_ASSET_ACCEPTANCE_RECEIPT_INVALID_JSON"); }
  if (!object(receipt) || receipt.schemaVersion !== 1 ||
      receipt.provider !== "neon-object-storage" || receipt.privacy !== "private") {
    return rejected("WORKFLOW_ASSET_ACCEPTANCE_RECEIPT_INVALID_SCHEMA");
  }
  let expectedOrigin;
  try {
    const parsed = new URL(String(corsOrigin || ""));
    if (parsed.protocol !== "https:" || parsed.username || parsed.password ||
        parsed.pathname !== "/" || parsed.search || parsed.hash) throw new Error("invalid");
    expectedOrigin = parsed.origin;
  } catch {
    return rejected("WORKFLOW_ASSET_ACCEPTANCE_ORIGIN_INVALID");
  }
  if (typeof endpoint !== "string" || receipt.endpoint !== endpoint ||
      typeof bucket !== "string" || receipt.bucket !== bucket ||
      receipt.corsOrigin !== expectedOrigin) {
    return rejected("WORKFLOW_ASSET_ACCEPTANCE_TARGET_MISMATCH");
  }
  const verifiedAtMs = Date.parse(receipt.verifiedAt);
  if (!Number.isFinite(verifiedAtMs) || !Number.isFinite(now) ||
      verifiedAtMs > now + FUTURE_SKEW_MS || now - verifiedAtMs > maxAgeMs) {
    return rejected("WORKFLOW_ASSET_ACCEPTANCE_RECEIPT_EXPIRED");
  }
  const requiredTrue = [
    "signedUploadVerified",
    "anonymousReadDenied",
    "authenticatedReadVerified",
    "presignedDownloadVerified",
    "checksumVerified",
    "cleanupVerified"
  ];
  if (requiredTrue.some(key => receipt[key] !== true) ||
      receipt.corsPreflightVerified !== true) {
    return rejected("WORKFLOW_ASSET_ACCEPTANCE_CHECKS_INCOMPLETE");
  }
  return Object.freeze({
    valid: true,
    reason: null,
    corsPreflightVerified: true,
    conditionalPutVerified: receipt.conditionalPutVerified === true,
    verifiedAt: new Date(verifiedAtMs).toISOString(),
    endpoint,
    bucket,
    corsOrigin: expectedOrigin
  });
}
