import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { inspectNeonStorageCors, inspectNeonStorageCorsXml } from "./inspect-neon-storage-cors.mjs";

const origin = "https://staging.example.test";
const xml = [
  '<CORSConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/">',
  '<CORSRule>',
  '<AllowedOrigin>' + origin + '</AllowedOrigin>',
  '<AllowedMethod>GET</AllowedMethod><AllowedMethod>HEAD</AllowedMethod><AllowedMethod>PUT</AllowedMethod>',
  '<AllowedHeader>content-type</AllowedHeader><AllowedHeader>if-none-match</AllowedHeader>',
  '<AllowedHeader>x-amz-meta-asset-id</AllowedHeader><AllowedHeader>x-amz-meta-expected-size</AllowedHeader>',
  '<AllowedHeader>x-amz-meta-owner-id</AllowedHeader><AllowedHeader>x-amz-meta-project-id</AllowedHeader>',
  '<ExposeHeader>ETag</ExposeHeader><MaxAgeSeconds>300</MaxAgeSeconds>',
  '</CORSRule></CORSConfiguration>'
].join("");

function fakeStorage({ readiness = { ready: true, storage: "private" }, policy = xml, error = null } = {}) {
  const calls = [];
  return {
    calls,
    bucket: "executive-visuals-media",
    endpoint: "https://storage.example.test",
    async checkReadiness() { calls.push("readiness"); return readiness; },
    async getBucketCorsConfiguration() {
      calls.push("get-cors");
      if (error) throw error;
      return policy;
    }
  };
}

test("inspects the exact restricted single-origin policy without modifying it", async () => {
  const storage = fakeStorage();
  const result = await inspectNeonStorageCors({ storage, corsOrigin: origin });
  assert.equal(result.inspected, true);
  assert.equal(result.privateBucket, true);
  assert.equal(result.policyPresent, true);
  assert.equal(result.policyMatchesExpected, true);
  assert.deepEqual(result.findings, []);
  assert.deepEqual(storage.calls, ["readiness", "get-cors"]);
  assert.equal("putBucketCorsConfiguration" in storage, false);
});

test("reports wildcard CORS as a security finding without changing the bucket", async () => {
  const storage = fakeStorage({ policy: xml.replace(origin, "*") });
  const result = await inspectNeonStorageCors({ storage, corsOrigin: origin });
  assert.equal(result.wildcardOrigins, true);
  assert.equal(result.policyMatchesExpected, false);
  assert.ok(result.findings.includes("WILDCARD_ORIGIN_PRESENT"));
  assert.deepEqual(storage.calls, ["readiness", "get-cors"]);
});

test("reports unexpected methods, headers, exposed headers and cache age", () => {
  const changed = xml
    .replace("<AllowedMethod>PUT</AllowedMethod>", "<AllowedMethod>POST</AllowedMethod><AllowedMethod>PUT</AllowedMethod>")
    .replace("<AllowedHeader>if-none-match</AllowedHeader>", "<AllowedHeader>*</AllowedHeader><AllowedHeader>if-none-match</AllowedHeader>")
    .replace("<ExposeHeader>ETag</ExposeHeader>", "<ExposeHeader>x-amz-meta-owner-id</ExposeHeader>")
    .replace("<MaxAgeSeconds>300</MaxAgeSeconds>", "<MaxAgeSeconds>3600</MaxAgeSeconds>");
  const result = inspectNeonStorageCorsXml(changed, origin);
  assert.equal(result.policyMatchesExpected, false);
  assert.deepEqual(result.findings.sort(), [
    "EXPOSED_HEADER_SET_MISMATCH", "METHOD_SET_MISMATCH",
    "PREFLIGHT_MAX_AGE_MISMATCH", "REQUEST_HEADER_SET_MISMATCH"
  ].sort());
});

test("reports a missing CORS policy and refuses an invalid expected origin", () => {
  const missing = inspectNeonStorageCorsXml("", origin);
  assert.equal(missing.policyPresent, false);
  assert.ok(missing.findings.includes("CORS_POLICY_MISSING"));
  assert.throws(() => inspectNeonStorageCorsXml(xml, "http://staging.example.test"), /HTTPS/);
});

test("does not inspect or trust CORS when the bucket is not confirmed private", async () => {
  const storage = fakeStorage({ readiness: { ready: true, storage: "public" } });
  const result = await inspectNeonStorageCors({ storage, corsOrigin: origin });
  assert.equal(result.privateBucket, false);
  assert.deepEqual(result.findings, ["BUCKET_NOT_CONFIRMED_PRIVATE"]);
  assert.deepEqual(storage.calls, ["readiness"]);
});

test("treats provider 404 as missing policy and propagates other storage errors", async () => {
  const missing = fakeStorage({ error: Object.assign(new Error("not found"), { code: "NEON_STORAGE_HTTP_404", status: 404 }) });
  const result = await inspectNeonStorageCors({ storage: missing, corsOrigin: origin });
  assert.equal(result.policyPresent, false);
  assert.ok(result.findings.includes("CORS_POLICY_MISSING"));
  const failed = fakeStorage({ error: Object.assign(new Error("denied"), { code: "NEON_STORAGE_HTTP_403", status: 403 }) });
  await assert.rejects(() => inspectNeonStorageCors({ storage: failed, corsOrigin: origin }), /denied/);
});


test("read-only CORS inspection workflow is branch-bound and cannot mutate storage", async () => {
  const workflow = await readFile(new URL("../.github/workflows/neon-storage-cors-inspect.yml", import.meta.url), "utf8");
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /refs\/heads\/fix\/neon-security-migration-integration-base/);
  assert.match(workflow, /environment:\s*staging/);
  assert.match(workflow, /contents:\s*read/);
  assert.doesNotMatch(workflow, /actions:\s*write|PutBucketCors|configure:neon-storage-cors|putBucketCorsConfiguration/i);
  assert.doesNotMatch(workflow, /^\s+(?:push|pull_request):/m);
});
