const APPROVED_BRANCH_ID = "br-rapid-cherry-bemy096c";
const APPROVED_REGION = "us-east-2";
const APPROVED_BUCKET = "executive-visuals-media";

export function validateApprovedNeonStagingStorageIdentity({
  endpoint,
  region,
  bucket,
  accessKeyId,
  secretAccessKey
} = {}) {
  let parsed;
  try { parsed = new URL(String(endpoint || "")); }
  catch { throw new Error("Neon media backup endpoint must be an absolute URL."); }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password ||
      parsed.pathname !== "/" || parsed.search || parsed.hash ||
      !parsed.hostname.startsWith(APPROVED_BRANCH_ID + ".storage.") ||
      !parsed.hostname.endsWith("." + APPROVED_REGION + ".aws.neon.tech")) {
    throw new Error("Neon media backup endpoint is not the exact approved isolated staging branch storage endpoint.");
  }
  if (region !== APPROVED_REGION || bucket !== APPROVED_BUCKET) {
    throw new Error("Neon media backup region or bucket does not match the approved isolated staging identity.");
  }
  if (!/^nak_live_[A-Za-z0-9_-]{8,}$/.test(String(accessKeyId || "")) ||
      !/^nsk_live_[A-Za-z0-9_-]{8,}$/.test(String(secretAccessKey || ""))) {
    throw new Error("Neon media backup requires branch-scoped staging Object Storage credentials.");
  }
  return Object.freeze({
    projectId: "hidden-boat-85273783",
    branchId: APPROVED_BRANCH_ID,
    region: APPROVED_REGION,
    bucket: APPROVED_BUCKET
  });
}
