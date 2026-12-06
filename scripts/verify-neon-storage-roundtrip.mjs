import { createHash, randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { createNeonObjectStorage } from "../server/neon-object-storage.mjs";

const MIME = "text/plain";
const FIXTURE = Buffer.from("Executive Visuals isolated Neon storage acceptance fixture v2\n");
const UPLOAD_SIGNED_HEADERS = [
  "content-type", "host", "if-none-match", "x-amz-meta-asset-id",
  "x-amz-meta-expected-size", "x-amz-meta-owner-id", "x-amz-meta-project-id"
].sort().join(";");
const CORS_REQUEST_HEADERS = [
  "content-type", "if-none-match", "x-amz-meta-asset-id",
  "x-amz-meta-expected-size", "x-amz-meta-owner-id", "x-amz-meta-project-id"
].sort().join(",");

function assertPrivateSignedUrl(value, { endpoint, bucket, objectPath, expiresIn, signedHeaders }) {
  const parsed = new URL(value);
  const expectedEndpoint = new URL(endpoint);
  const expectedPath = "/" + encodeURIComponent(bucket) + "/" + objectPath;
  const signature = parsed.searchParams.get("X-Amz-Signature") || "";
  if (expectedEndpoint.protocol !== "https:" || parsed.protocol !== "https:" ||
      parsed.origin !== expectedEndpoint.origin || parsed.pathname !== expectedPath ||
      parsed.username || parsed.password || parsed.hash ||
      parsed.searchParams.get("X-Amz-Algorithm") !== "AWS4-HMAC-SHA256" ||
      parsed.searchParams.get("X-Amz-Expires") !== String(expiresIn) ||
      parsed.searchParams.get("X-Amz-SignedHeaders") !== signedHeaders ||
      !parsed.searchParams.get("X-Amz-Credential") ||
      !parsed.searchParams.get("X-Amz-Date") || !/^[a-f0-9]{64}$/i.test(signature)) {
    throw new Error("Neon returned a signed URL outside the configured private endpoint, bucket, object path or signed-header contract.");
  }
  return parsed;
}

export async function runNeonStorageRoundtrip({
  storage,
  fetchImpl = globalThis.fetch,
  fixture = FIXTURE,
  corsOrigin
} = {}) {
  if (!storage || typeof storage.checkReadiness !== "function" ||
      typeof storage.verifyObject !== "function" ||
      typeof storage.createSignedUploadUrl !== "function" ||
      typeof storage.createSignedUrl !== "function" || typeof storage.remove !== "function" ||
      typeof storage.endpoint !== "string" || typeof storage.bucket !== "string") {
    throw new Error("A complete Neon Object Storage adapter is required.");
  }
  if (typeof fetchImpl !== "function") throw new Error("A fetch implementation is required.");
  let origin;
  try {
    const parsedOrigin = new URL(String(corsOrigin || ""));
    if (parsedOrigin.protocol !== "https:" || parsedOrigin.username || parsedOrigin.password ||
        parsedOrigin.pathname !== "/" || parsedOrigin.search || parsedOrigin.hash) throw new Error("invalid");
    origin = parsedOrigin.origin;
  } catch {
    throw new Error("A valid HTTPS staging application origin is required for the Neon CORS preflight.");
  }
  if (!(fixture instanceof Uint8Array) || fixture.byteLength < 1) {
    throw new Error("The storage acceptance fixture must contain bytes.");
  }

  const ownerId = randomUUID();
  const projectId = randomUUID();
  const assetId = randomUUID();
  const objectPath = ownerId + "/" + projectId + "/" + assetId + "/roundtrip.txt";
  const sha256 = createHash("sha256").update(fixture).digest("hex");
  const metadata = { ownerId, projectId, assetId, expectedSize: fixture.byteLength };
  let uploadAttempted = false;
  let primaryError = null;
  let receipt = null;

  try {
    const readiness = await storage.checkReadiness();
    if (readiness?.ready !== true || readiness?.storage !== "private") {
      throw new Error("Neon storage readiness did not confirm a private bucket.");
    }

    const preflightUrl = storage.endpoint + "/" + encodeURIComponent(storage.bucket) + "/" + objectPath;
    const preflight = await fetchImpl(preflightUrl, {
      method: "OPTIONS",
      headers: {
        Origin: origin,
        "Access-Control-Request-Method": "PUT",
        "Access-Control-Request-Headers": CORS_REQUEST_HEADERS
      },
      redirect: "error"
    });
    const allowOrigin = preflight.headers?.get?.("access-control-allow-origin") || "";
    const allowMethods = (preflight.headers?.get?.("access-control-allow-methods") || "")
      .split(",").map(value => value.trim().toUpperCase());
    const allowHeaders = (preflight.headers?.get?.("access-control-allow-headers") || "")
      .split(",").map(value => value.trim().toLowerCase());
    if (!preflight.ok || allowOrigin !== origin || !allowMethods.includes("PUT") ||
        CORS_REQUEST_HEADERS.split(",").some(header => !allowHeaders.includes(header))) {
      throw new Error("Neon storage CORS preflight did not explicitly allow the staging origin, PUT method and required signed upload headers.");
    }

    const signedUploadUrl = await storage.createSignedUploadUrl(objectPath, MIME, 120, metadata);
    assertPrivateSignedUrl(signedUploadUrl, {
      endpoint: storage.endpoint, bucket: storage.bucket, objectPath,
      expiresIn: 120, signedHeaders: UPLOAD_SIGNED_HEADERS
    });

    const uploadHeaders = {
      "content-type": MIME,
      "if-none-match": "*",
      "x-amz-meta-asset-id": assetId,
      "x-amz-meta-expected-size": String(fixture.byteLength),
      "x-amz-meta-owner-id": ownerId,
      "x-amz-meta-project-id": projectId
    };
    // Set before sending: a network failure can occur after the object was accepted.
    // Cleanup is idempotent and must still run for an ambiguous upload outcome.
    uploadAttempted = true;
    const uploadResponse = await fetchImpl(signedUploadUrl, {
      method: "PUT", headers: uploadHeaders, body: fixture, redirect: "error"
    });
    if (!uploadResponse.ok) {
      throw new Error("Presigned upload failed (HTTP " + uploadResponse.status + ").");
    }

    // Reuse the same short-lived capability with different bytes. A successful
    // second PUT would prove that the create-only precondition is not enforced.
    const overwriteProbe = Buffer.concat([Buffer.from(fixture), Buffer.from("\\nOVERWRITE-PROBE")]);
    const duplicateResponse = await fetchImpl(signedUploadUrl, {
      method: "PUT", headers: uploadHeaders, body: overwriteProbe, redirect: "error"
    });
    if (duplicateResponse.status !== 412) {
      throw new Error("Neon did not enforce create-only If-None-Match: * on a repeated PUT (expected HTTP 412, received " + duplicateResponse.status + ").");
    }

    const anonymousUrl = storage.endpoint + "/" + encodeURIComponent(storage.bucket) + "/" + objectPath;
    const anonymousResponse = await fetchImpl(anonymousUrl, { method: "GET", redirect: "error" });
    if (![401, 403].includes(anonymousResponse.status)) {
      throw new Error("Private Neon object was readable without authorization (HTTP " + anonymousResponse.status + ").");
    }

    const verified = await storage.verifyObject(objectPath, {
      ...metadata, expectedSha256: sha256, contentType: MIME,
      expectedMetadata: { ownerId, projectId, assetId, expectedSize: fixture.byteLength }
    });
    if (verified.sha256 !== sha256 || verified.size !== fixture.byteLength) {
      throw new Error("Authenticated read-back did not match the uploaded fixture.");
    }

    const signedUrl = await storage.createSignedUrl(objectPath, 120);
    assertPrivateSignedUrl(signedUrl, {
      endpoint: storage.endpoint, bucket: storage.bucket, objectPath,
      expiresIn: 120, signedHeaders: "host"
    });
    const downloadResponse = await fetchImpl(signedUrl, { method: "GET", redirect: "error" });
    if (!downloadResponse.ok) throw new Error("Presigned download failed (HTTP " + downloadResponse.status + ").");
    const downloaded = new Uint8Array(await downloadResponse.arrayBuffer());
    const downloadHash = createHash("sha256").update(downloaded).digest("hex");
    if (downloaded.byteLength !== fixture.byteLength || downloadHash !== sha256) {
      throw new Error("Presigned download bytes do not match the uploaded fixture.");
    }

    receipt = Object.freeze({
      ready: true,
      provider: "neon-object-storage",
      privacy: "private",
      corsPreflightVerified: true,
      signedUploadVerified: true,
      conditionalPutVerified: true,
      anonymousReadDenied: true,
      authenticatedReadVerified: true,
      presignedDownloadVerified: true,
      checksumVerified: true,
      cleanupPending: true
    });
  } catch (error) {
    primaryError = error;
  }

  let cleanupError = null;
  if (uploadAttempted) {
    try {
      const removed = await storage.remove(objectPath);
      if (removed !== true) throw new Error("Neon storage did not confirm deletion of the temporary acceptance object.");
    } catch (error) { cleanupError = error; }
  }

  if (primaryError && cleanupError) {
    throw new AggregateError([primaryError, cleanupError], "Neon storage acceptance failed and cleanup also failed.");
  }
  if (primaryError) throw primaryError;
  if (cleanupError) throw new Error("Neon storage acceptance passed but its temporary object could not be deleted.");
  return Object.freeze({
    ...receipt,
    schemaVersion: 1,
    endpoint: storage.endpoint,
    bucket: storage.bucket,
    corsOrigin: origin,
    verifiedAt: new Date().toISOString(),
    cleanupPending: false,
    cleanupVerified: true
  });
}

async function main() {
  const required = [
    "NEON_STORAGE_ENDPOINT", "NEON_STORAGE_REGION",
    "NEON_STORAGE_ACCESS_KEY_ID", "NEON_STORAGE_SECRET_ACCESS_KEY",
    "NEON_STORAGE_BUCKET", "NEON_STORAGE_CORS_ORIGIN"
  ];
  const missing = required.filter(name => !String(process.env[name] || "").trim());
  if (missing.length) {
    throw new Error("Missing required Neon storage settings: " + missing.join(", "));
  }
  const storage = createNeonObjectStorage({
    endpoint: process.env.NEON_STORAGE_ENDPOINT,
    region: process.env.NEON_STORAGE_REGION,
    accessKeyId: process.env.NEON_STORAGE_ACCESS_KEY_ID,
    secretAccessKey: process.env.NEON_STORAGE_SECRET_ACCESS_KEY,
    bucket: process.env.NEON_STORAGE_BUCKET,
    maxBytes: 1024 * 1024
  });
  const result = await runNeonStorageRoundtrip({
    storage, corsOrigin: process.env.NEON_STORAGE_CORS_ORIGIN
  });
  const serializedReceipt = JSON.stringify(result, null, 2) + "\n";
  const receiptPath = String(process.env.NEON_STORAGE_ACCEPTANCE_RECEIPT_PATH || "").trim();
  if (receiptPath) {
    await writeFile(receiptPath, serializedReceipt, { encoding: "utf8", flag: "wx", mode: 0o600 });
    process.stdout.write("Verified staging acceptance receipt written to the configured temporary output path.\n");
  }
  process.stdout.write(serializedReceipt);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    process.stderr.write("Neon storage acceptance failed: " + String(error?.message || error) + "\n");
    process.exitCode = 1;
  });
}
