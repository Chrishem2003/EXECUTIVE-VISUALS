import { pathToFileURL } from "node:url";
import { createNeonObjectStorage } from "../server/neon-object-storage.mjs";

const EXPECTED_METHODS = ["GET", "HEAD", "PUT"];
const EXPECTED_HEADERS = [
  "content-type",
  "if-none-match",
  "x-amz-meta-asset-id",
  "x-amz-meta-expected-size",
  "x-amz-meta-owner-id",
  "x-amz-meta-project-id"
];

function normalizedOrigin(value) {
  let parsed;
  try { parsed = new URL(String(value || "")); } catch { throw new Error("A valid HTTPS staging application origin is required."); }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password ||
      parsed.pathname !== "/" || parsed.search || parsed.hash) {
    throw new Error("The staging application origin must be HTTPS and must not contain credentials, a path, query or fragment.");
  }
  return parsed.origin;
}

function values(xml, tag) {
  const expression = new RegExp("<" + tag + ">([\\s\\S]*?)</" + tag + ">", "gi");
  return [...String(xml).matchAll(expression)].map(match => match[1].trim());
}

function assertRestrictedCors(xml, expectedOrigin) {
  if (typeof xml !== "string" || !xml.trim() || /<AllowedOrigin>\s*\*\s*<\/AllowedOrigin>/i.test(xml)) {
    throw new Error("Neon bucket CORS configuration is missing or still allows wildcard origins.");
  }
  const rules = [...xml.matchAll(/<CORSRule\b[^>]*>([\s\S]*?)<\/CORSRule>/gi)];
  if (rules.length !== 1) throw new Error("Neon bucket CORS must contain exactly one application rule.");
  const rule = rules[0][1];
  const origins = values(rule, "AllowedOrigin").sort();
  const methods = values(rule, "AllowedMethod").map(value => value.toUpperCase()).sort();
  const headers = values(rule, "AllowedHeader").map(value => value.toLowerCase()).sort();
  const expectedMethods = [...EXPECTED_METHODS].sort();
  const expectedHeaders = [...EXPECTED_HEADERS].sort();
  if (origins.length !== 1 || origins[0] !== expectedOrigin ||
      JSON.stringify(methods) !== JSON.stringify(expectedMethods) ||
      JSON.stringify(headers) !== JSON.stringify(expectedHeaders) ||
      JSON.stringify(values(rule, "ExposeHeader").map(value => value.toLowerCase()).sort()) !== JSON.stringify(["etag"]) ||
      values(rule, "MaxAgeSeconds").length !== 1 || values(rule, "MaxAgeSeconds")[0] !== "300") {
    throw new Error("Neon bucket CORS did not persist the exact staging origin, methods, headers and preflight cache limit.");
  }
  return Object.freeze({
    origin: expectedOrigin,
    methods: Object.freeze(expectedMethods),
    headers: Object.freeze(expectedHeaders),
    maxAgeSeconds: 300
  });
}

export async function configureNeonStorageCors({ storage, corsOrigin } = {}) {
  if (!storage || typeof storage.checkReadiness !== "function" ||
      typeof storage.putBucketCorsConfiguration !== "function" ||
      typeof storage.getBucketCorsConfiguration !== "function" ||
      typeof storage.bucket !== "string" || typeof storage.endpoint !== "string") {
    throw new Error("A complete Neon Object Storage adapter with bucket CORS support is required.");
  }
  const origin = normalizedOrigin(corsOrigin);
  const readiness = await storage.checkReadiness();
  if (readiness?.ready !== true || readiness?.storage !== "private") {
    throw new Error("Neon storage readiness did not confirm the private staging bucket.");
  }
  await storage.putBucketCorsConfiguration({ origin });
  const verified = assertRestrictedCors(await storage.getBucketCorsConfiguration(), origin);
  return Object.freeze({
    configured: true,
    verified: true,
    bucket: storage.bucket,
    endpoint: storage.endpoint,
    origin: verified.origin,
    allowedMethods: verified.methods,
    allowedHeaders: verified.headers,
    maxAgeSeconds: verified.maxAgeSeconds,
    wildcardOrigins: false
  });
}

async function main() {
  const required = [
    "NEON_STORAGE_ENDPOINT", "NEON_STORAGE_REGION",
    "NEON_STORAGE_ACCESS_KEY_ID", "NEON_STORAGE_SECRET_ACCESS_KEY",
    "NEON_STORAGE_BUCKET", "NEON_STORAGE_CORS_ORIGIN"
  ];
  const missing = required.filter(name => !String(process.env[name] || "").trim());
  if (missing.length) throw new Error("Missing required Neon storage settings: " + missing.join(", "));
  const storage = createNeonObjectStorage({
    endpoint: process.env.NEON_STORAGE_ENDPOINT,
    region: process.env.NEON_STORAGE_REGION,
    accessKeyId: process.env.NEON_STORAGE_ACCESS_KEY_ID,
    secretAccessKey: process.env.NEON_STORAGE_SECRET_ACCESS_KEY,
    bucket: process.env.NEON_STORAGE_BUCKET,
    maxBytes: 1024 * 1024
  });
  const result = await configureNeonStorageCors({ storage, corsOrigin: process.env.NEON_STORAGE_CORS_ORIGIN });
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    process.stderr.write("Neon storage CORS configuration failed: " + String(error?.message || error) + "\n");
    process.exitCode = 1;
  });
}
