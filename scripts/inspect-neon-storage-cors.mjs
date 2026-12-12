import { pathToFileURL } from "node:url";
import { createNeonObjectStorage } from "../server/neon-object-storage.mjs";

const EXPECTED_METHODS = ["GET", "HEAD", "PUT"];
const EXPECTED_HEADERS = [
  "content-type", "if-none-match", "x-amz-meta-asset-id",
  "x-amz-meta-expected-size", "x-amz-meta-owner-id", "x-amz-meta-project-id"
];

function decodeXml(value) {
  return String(value).replace(/&(?:amp|lt|gt|quot|apos);/g, entity => ({
    "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": "\"", "&apos;": "'"
  })[entity]);
}

function tagValues(xml, tag) {
  const expression = new RegExp("<" + tag + "\\b[^>]*>([\\s\\S]*?)</" + tag + "\\s*>", "gi");
  return [...String(xml).matchAll(expression)].map(match => decodeXml(match[1].trim()));
}

function normalizedOrigin(value) {
  let parsed;
  try { parsed = new URL(String(value || "")); } catch { throw new Error("A valid HTTPS staging application origin is required."); }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password ||
      parsed.pathname !== "/" || parsed.search || parsed.hash) {
    throw new Error("The staging application origin must be HTTPS and must not contain credentials, a path, query or fragment.");
  }
  return parsed.origin;
}

export function inspectNeonStorageCorsXml(xml, expectedOrigin) {
  const origin = normalizedOrigin(expectedOrigin);
  if (typeof xml !== "string" || !xml.trim()) {
    return Object.freeze({ policyPresent: false, policyMatchesExpected: false, wildcardOrigins: false, rules: [], findings: ["CORS_POLICY_MISSING"] });
  }
  const ruleBlocks = [...xml.matchAll(/<CORSRule\b[^>]*>([\s\S]*?)<\/CORSRule\s*>/gi)].map(match => match[1]);
  const rules = ruleBlocks.map(rule => Object.freeze({
    origins: tagValues(rule, "AllowedOrigin"),
    methods: tagValues(rule, "AllowedMethod").map(value => value.toUpperCase()).sort(),
    headers: tagValues(rule, "AllowedHeader").map(value => value.toLowerCase()).sort(),
    exposedHeaders: tagValues(rule, "ExposeHeader").map(value => value.toLowerCase()).sort(),
    maxAgeSeconds: tagValues(rule, "MaxAgeSeconds").map(Number)
  }));
  const wildcardOrigins = rules.some(rule => rule.origins.includes("*"));
  const findings = [];
  if (wildcardOrigins) findings.push("WILDCARD_ORIGIN_PRESENT");
  if (rules.length !== 1) findings.push("EXPECTED_EXACTLY_ONE_CORS_RULE");
  if (rules.length === 1) {
    const rule = rules[0];
    if (rule.origins.length !== 1 || rule.origins[0] !== origin) findings.push("STAGING_ORIGIN_MISMATCH");
    if (JSON.stringify(rule.methods) !== JSON.stringify([...EXPECTED_METHODS].sort())) findings.push("METHOD_SET_MISMATCH");
    if (JSON.stringify(rule.headers) !== JSON.stringify([...EXPECTED_HEADERS].sort())) findings.push("REQUEST_HEADER_SET_MISMATCH");
    if (JSON.stringify(rule.exposedHeaders) !== JSON.stringify(["etag"])) findings.push("EXPOSED_HEADER_SET_MISMATCH");
    if (rule.maxAgeSeconds.length !== 1 || rule.maxAgeSeconds[0] !== 300) findings.push("PREFLIGHT_MAX_AGE_MISMATCH");
  }
  return Object.freeze({
    policyPresent: true,
    policyMatchesExpected: findings.length === 0,
    wildcardOrigins,
    expectedOrigin: origin,
    expectedMethods: [...EXPECTED_METHODS],
    expectedHeaders: [...EXPECTED_HEADERS],
    rules,
    findings
  });
}

export async function inspectNeonStorageCors({ storage, corsOrigin } = {}) {
  if (!storage || typeof storage.checkReadiness !== "function" ||
      typeof storage.getBucketCorsConfiguration !== "function" ||
      typeof storage.bucket !== "string" || typeof storage.endpoint !== "string") {
    throw new Error("A complete Neon Object Storage adapter with bucket CORS read support is required.");
  }
  const origin = normalizedOrigin(corsOrigin);
  const readiness = await storage.checkReadiness();
  if (readiness?.ready !== true || readiness?.storage !== "private") {
    return Object.freeze({
      inspected: true, bucket: storage.bucket, endpoint: storage.endpoint,
      privateBucket: false, policyPresent: false, policyMatchesExpected: false,
      wildcardOrigins: false, findings: ["BUCKET_NOT_CONFIRMED_PRIVATE"]
    });
  }
  let xml;
  try {
    xml = await storage.getBucketCorsConfiguration();
  } catch (error) {
    if (error?.code === "NEON_STORAGE_HTTP_404" || error?.status === 404) {
      return Object.freeze({
        inspected: true, bucket: storage.bucket, endpoint: storage.endpoint,
        privateBucket: true, policyPresent: false, policyMatchesExpected: false,
        wildcardOrigins: false, findings: ["CORS_POLICY_MISSING"]
      });
    }
    throw error;
  }
  return Object.freeze({
    inspected: true,
    bucket: storage.bucket,
    endpoint: storage.endpoint,
    privateBucket: true,
    ...inspectNeonStorageCorsXml(xml, origin)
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
    bucket: process.env.NEON_STORAGE_BUCKET
  });
  const result = await inspectNeonStorageCors({ storage, corsOrigin: process.env.NEON_STORAGE_CORS_ORIGIN });
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  if (!result.policyMatchesExpected) process.exitCode = 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    process.stderr.write("Neon storage CORS inspection failed: " + String(error?.message || error) + "\n");
    process.exitCode = 1;
  });
}
