import { createHash, randomUUID } from "node:crypto";
import { createNeonObjectStorage } from "../server/neon-object-storage.mjs";

function required(name) {
  const value = String(process.env[name] || "").trim();
  if (!value) throw Object.assign(new Error(name + " is required for isolated Neon storage acceptance."), { code: "NEON_STORAGE_CONFIG_MISSING" });
  return value;
}

function assert(condition, message, code = "NEON_STORAGE_ACCEPTANCE_FAILED") {
  if (!condition) throw Object.assign(new Error(message), { code });
}

function allowOrigin(response, origin, label) {
  const actual = response.headers.get("access-control-allow-origin");
  assert(actual === origin, label + " did not return the exact configured Access-Control-Allow-Origin.");
}

const endpoint = required("NEON_STORAGE_ENDPOINT");
const bucket = required("NEON_STORAGE_BUCKET");
const origin = required("NEON_STORAGE_CORS_ORIGIN");
const parsedOrigin = new URL(origin);
assert(parsedOrigin.protocol === "https:" && parsedOrigin.origin === origin,
  "NEON_STORAGE_CORS_ORIGIN must be an exact HTTPS origin without a path.");
const storage = createNeonObjectStorage();
const ownerId = randomUUID();
const projectId = randomUUID();
const assetId = randomUUID();
const path = ownerId + "/" + projectId + "/" + assetId + "/round-trip-" + randomUUID() + ".txt";
const bytes = Buffer.from("Executive Visuals private storage acceptance " + randomUUID(), "utf8");
const sha256 = createHash("sha256").update(bytes).digest("hex");
const contentType = "text/plain";
const uploadHeaders = {
  "content-type": contentType,
  "if-none-match": "*",
  "x-amz-meta-owner-id": ownerId,
  "x-amz-meta-project-id": projectId,
  "x-amz-meta-asset-id": assetId,
  "x-amz-meta-expected-size": String(bytes.length)
};
const requestedHeaders = Object.keys(uploadHeaders).sort();
const endpointUrl = new URL(endpoint);
const objectUrl = new URL(
  [bucket, ...path.split("/").map(segment => encodeURIComponent(segment))].join("/"),
  endpointUrl.origin + "/"
);

let putAttempted = false;
let failure = null;
let cleanupFailure = null;

try {
  const readiness = await storage.checkReadiness();
  assert(readiness?.ready === true && readiness?.storage === "private",
    "Neon private object storage bucket readiness probe did not pass.");

  const preflight = await fetch(objectUrl, {
    method: "OPTIONS",
    headers: {
      Origin: origin,
      "Access-Control-Request-Method": "PUT",
      "Access-Control-Request-Headers": requestedHeaders.join(",")
    },
    signal: AbortSignal.timeout(30000)
  });
  assert(preflight.ok, "Private bucket CORS preflight failed with HTTP " + preflight.status + ".");
  allowOrigin(preflight, origin, "Private bucket CORS preflight");
  const methods = String(preflight.headers.get("access-control-allow-methods") || "")
    .split(",").map(value => value.trim().toUpperCase());
  assert(methods.includes("PUT"), "Private bucket CORS policy does not allow browser PUT requests.");
  const allowedHeaders = String(preflight.headers.get("access-control-allow-headers") || "")
    .split(",").map(value => value.trim().toLowerCase());
  const headerAllowed = name => allowedHeaders.some(rule =>
    rule === "*" || rule === name || (rule.endsWith("*") && name.startsWith(rule.slice(0, -1))));
  assert(requestedHeaders.every(headerAllowed),
    "Private bucket CORS policy does not allow every signed upload header.");

  const uploadUrl = await storage.createSignedUploadUrl(path, contentType, 300, {
    ownerId, projectId, assetId, expectedSize: bytes.length
  });
  putAttempted = true;
  const upload = await fetch(uploadUrl, {
    method: "PUT",
    headers: { ...uploadHeaders, Origin: origin },
    body: bytes,
    signal: AbortSignal.timeout(30000)
  });
  assert(upload.ok, "Signed create-only private upload failed with HTTP " + upload.status + ".");
  allowOrigin(upload, origin, "Private bucket PUT response");

  const duplicateUpload = await fetch(uploadUrl, {
    method: "PUT",
    headers: { ...uploadHeaders, Origin: origin },
    body: bytes,
    signal: AbortSignal.timeout(30000)
  });
  assert(duplicateUpload.status === 409 || duplicateUpload.status === 412,
    "Private bucket did not enforce create-only upload semantics; repeated PUT returned HTTP " + duplicateUpload.status + ".");
  allowOrigin(duplicateUpload, origin, "Private bucket conditional PUT response");

  const receipt = await storage.verifyObject(path, {
    expectedSize: bytes.length,
    expectedSha256: sha256,
    contentType,
    expectedMetadata: { ownerId, projectId, assetId, expectedSize: bytes.length }
  });
  assert(receipt?.size === bytes.length && receipt?.sha256 === sha256 && receipt?.contentType === contentType,
    "Authenticated private object verification did not match the uploaded bytes.");

  const downloadUrl = await storage.createSignedUrl(path, 300);
  const download = await fetch(downloadUrl, {
    headers: { Origin: origin },
    signal: AbortSignal.timeout(30000)
  });
  assert(download.ok, "Signed private download failed with HTTP " + download.status + ".");
  allowOrigin(download, origin, "Private bucket GET response");
  const downloaded = Buffer.from(await download.arrayBuffer());
  assert(downloaded.length === bytes.length, "Signed private download returned an unexpected byte count.");
  assert(createHash("sha256").update(downloaded).digest("hex") === sha256,
    "Signed private download checksum does not match the original upload.");

  console.log(JSON.stringify({
    accepted: true,
    provider: "neon-object-storage",
    bucket,
    checks: ["bucket-readiness", "cors-preflight", "signed-create-only-put", "authenticated-size-type-sha256-readback", "signed-get-readback"],
    byteSize: bytes.length,
    sha256
  }));
} catch (error) {
  failure = error;
} finally {
  if (putAttempted) {
    try {
      await storage.remove(path);
    } catch (error) {
      cleanupFailure = error;
    }
  }
}

if (failure || cleanupFailure) {
  if (failure) console.error("Neon private storage acceptance failed:", failure.code || failure.name, failure.message);
  if (cleanupFailure) console.error("Neon private storage cleanup failed:", cleanupFailure.code || cleanupFailure.name, cleanupFailure.message);
  process.exitCode = 1;
}
