import { createHash, randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createNeonObjectStorage } from "../server/neon-object-storage.mjs";

const CANONICAL_STAGING_BUCKET = "executive-visuals-media";

const requiredEnvironment = [
  "NEON_STORAGE_ENDPOINT",
  "NEON_STORAGE_REGION",
  "NEON_STORAGE_ACCESS_KEY_ID",
  "NEON_STORAGE_SECRET_ACCESS_KEY",
  "NEON_STORAGE_BUCKET"
];

export function requireStagingConfiguration(env = process.env) {
  if (env.NEON_STORAGE_ACCEPTANCE_SCOPE !== "staging-only") {
    throw new Error("Private storage acceptance requires NEON_STORAGE_ACCEPTANCE_SCOPE=staging-only.");
  }
  const missing = requiredEnvironment.filter(name => typeof env[name] !== "string" || !env[name].trim());
  if (missing.length) {
    throw new Error("Private storage acceptance is missing required staging configuration: " + missing.join(", "));
  }
  if (env.NEON_STORAGE_BUCKET !== CANONICAL_STAGING_BUCKET) {
    throw new Error("Private storage acceptance must target the canonical isolated staging bucket.");
  }
  let endpoint;
  try { endpoint = new URL(env.NEON_STORAGE_ENDPOINT); } catch {
    throw new Error("Private storage acceptance requires the canonical isolated staging endpoint.");
  }
  const canonicalStagingHost =
    /^br-rapid-cherry-bemy096c\.storage\.[a-z0-9-]+\.us-east-2\.aws\.neon\.tech$/i;
  if (endpoint.protocol !== "https:" || !canonicalStagingHost.test(endpoint.hostname) ||
      endpoint.username || endpoint.password || endpoint.port ||
      endpoint.pathname !== "/" || endpoint.search || endpoint.hash ||
      env.NEON_STORAGE_REGION !== "us-east-2") {
    throw new Error("Private storage acceptance must target the isolated staging branch in us-east-2.");
  }
}

export async function runNeonStorageRoundTrip(storage, { bucket = storage?.bucket } = {}) {
  if (!storage || typeof storage.checkReadiness !== "function" ||
      typeof storage.upload !== "function" || typeof storage.verifyObject !== "function" ||
      typeof storage.remove !== "function") {
    throw new TypeError("Private storage acceptance requires readiness, upload, verify and cleanup operations.");
  }
  // Bind every stage of this destructive round-trip to the same canonical
  // staging bucket. A caller-supplied label must never override the client's
  // actual bucket identity.
  if (bucket !== CANONICAL_STAGING_BUCKET || storage.bucket !== CANONICAL_STAGING_BUCKET) {
    throw new Error("Private storage acceptance requires the canonical isolated staging bucket identity.");
  }

  const readiness = await storage.checkReadiness();
  if (readiness?.ready !== true || readiness.storage !== "private" ||
      readiness.provider !== "neon-object-storage" || readiness.bucket !== CANONICAL_STAGING_BUCKET) {
    throw new Error("Configured object storage did not confirm the canonical private staging bucket identity.");
  }

  const path = randomUUID() + "/acceptance/" + randomUUID() + ".txt";
  const payload = Buffer.from(
    "Executive Visuals private storage staging acceptance\n" +
    "scope=staging-only\n" +
    "nonce=" + randomUUID() + "\n",
    "utf8"
  );
  const sha256 = createHash("sha256").update(payload).digest("hex");
  let primaryError = null;

  try {
    const uploadReceipt = await storage.upload(path, payload, "text/plain");
    if (!uploadReceipt || uploadReceipt.bucket !== bucket || uploadReceipt.path !== path ||
        uploadReceipt.size !== payload.byteLength || uploadReceipt.contentType !== "text/plain") {
      throw new Error("Private storage upload returned a receipt that does not match the requested staging object.");
    }
    const receipt = await storage.verifyObject(path, {
      expectedSize: payload.byteLength,
      expectedSha256: sha256,
      contentType: "text/plain"
    });
    if (!receipt || receipt.bucket !== bucket || receipt.path !== path ||
        receipt.size !== payload.byteLength || receipt.sha256 !== sha256 ||
        receipt.contentType !== "text/plain") {
      throw new Error("Private storage verification returned a receipt that does not match the uploaded staging object.");
    }
    return Object.freeze({
      ready: true,
      provider: "neon-object-storage",
      storage: "private",
      bucket,
      size: payload.byteLength,
      sha256,
      cleanup: "removed"
    });
  } catch (error) {
    primaryError = error;
    throw error;
  } finally {
    try {
      const removed = await storage.remove(path);
      if (removed !== true) throw new Error("Private storage acceptance object cleanup was not confirmed.");
    } catch (cleanupError) {
      const cleanupMessage = String(cleanupError?.message || cleanupError).slice(0, 300);
      const message = "Private storage acceptance cleanup was not confirmed for temporary object " +
        path + ": " + cleanupMessage;
      if (primaryError) {
        throw new AggregateError([primaryError, cleanupError], message);
      }
      throw new Error(message, { cause: cleanupError });
    }
  }
}

async function main() {
  requireStagingConfiguration();
  const storage = createNeonObjectStorage();
  const result = await runNeonStorageRoundTrip(storage, { bucket: process.env.NEON_STORAGE_BUCKET });
  process.stdout.write(JSON.stringify(result) + "\n");
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : null;
if (invokedPath && import.meta.url === invokedPath) {
  main().catch(error => {
    process.stderr.write("Neon private storage staging acceptance failed: " +
      String(error?.message || error).slice(0, 800) + "\n");
    process.exitCode = 1;
  });
}
