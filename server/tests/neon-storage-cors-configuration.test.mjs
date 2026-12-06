import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { configureNeonStorageCors } from "../../scripts/configure-neon-storage-cors.mjs";

const origin = "https://staging.example.test";
const xml = [
  '<CORSConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/">',
  '<CORSRule>',
  '<AllowedOrigin>' + origin + '</AllowedOrigin>',
  '<AllowedMethod>GET</AllowedMethod><AllowedMethod>HEAD</AllowedMethod><AllowedMethod>PUT</AllowedMethod>',
  '<AllowedHeader>content-type</AllowedHeader><AllowedHeader>if-none-match</AllowedHeader>',
  '<AllowedHeader>x-amz-meta-asset-id</AllowedHeader><AllowedHeader>x-amz-meta-expected-size</AllowedHeader>',
  '<AllowedHeader>x-amz-meta-owner-id</AllowedHeader><AllowedHeader>x-amz-meta-project-id</AllowedHeader>',
  '<ExposeHeader>ETag</ExposeHeader>',
  '<MaxAgeSeconds>300</MaxAgeSeconds>',
  '</CORSRule></CORSConfiguration>'
].join("");

function fakeStorage({ readiness = { ready: true, storage: "private" }, persisted = xml } = {}) {
  const calls = [];
  return {
    calls,
    bucket: "executive-visuals-media",
    endpoint: "https://storage.example.test",
    async checkReadiness() { calls.push("readiness"); return readiness; },
    async putBucketCorsConfiguration(input) { calls.push(["put", input]); },
    async getBucketCorsConfiguration() { calls.push("get"); return persisted; }
  };
}

test("configures and re-reads an exact-origin private staging CORS policy", async () => {
  const storage = fakeStorage();
  const result = await configureNeonStorageCors({ storage, corsOrigin: origin });
  assert.deepEqual(result, {
    configured: true,
    verified: true,
    bucket: "executive-visuals-media",
    endpoint: "https://storage.example.test",
    origin,
    allowedMethods: ["GET", "HEAD", "PUT"],
    allowedHeaders: [
      "content-type", "if-none-match", "x-amz-meta-asset-id",
      "x-amz-meta-expected-size", "x-amz-meta-owner-id", "x-amz-meta-project-id"
    ],
    maxAgeSeconds: 300,
    wildcardOrigins: false
  });
  assert.deepEqual(storage.calls, ["readiness", ["put", { origin }], "get"]);
});

test("refuses wildcard CORS even when the storage provider returns success", async () => {
  const storage = fakeStorage({ persisted: xml.replace(origin, "*") });
  await assert.rejects(() => configureNeonStorageCors({ storage, corsOrigin: origin }), /wildcard origins/);
  assert.deepEqual(storage.calls, ["readiness", ["put", { origin }], "get"]);
});

test("refuses additional origins, methods or headers instead of silently widening access", async () => {
  for (const persisted of [
    xml.replace("</CORSRule>", "<AllowedOrigin>https://other.example.test</AllowedOrigin></CORSRule>"),
    xml.replace("<AllowedMethod>PUT</AllowedMethod>", "<AllowedMethod>POST</AllowedMethod><AllowedMethod>PUT</AllowedMethod>"),
    xml.replace("<AllowedHeader>if-none-match</AllowedHeader>", "<AllowedHeader>*</AllowedHeader><AllowedHeader>if-none-match</AllowedHeader>"),
    xml.replace("<MaxAgeSeconds>300</MaxAgeSeconds>", "<ExposeHeader>x-amz-meta-owner-id</ExposeHeader><MaxAgeSeconds>300</MaxAgeSeconds>")
  ]) {
    const storage = fakeStorage({ persisted });
    await assert.rejects(() => configureNeonStorageCors({ storage, corsOrigin: origin }), /exact staging origin, methods, headers/);
  }
});

test("does not change CORS when the bucket is not confirmed private", async () => {
  const storage = fakeStorage({ readiness: { ready: true, storage: "public" } });
  await assert.rejects(() => configureNeonStorageCors({ storage, corsOrigin: origin }), /private staging bucket/);
  assert.deepEqual(storage.calls, ["readiness"]);
});

test("requires a clean HTTPS origin before contacting storage", async () => {
  const storage = fakeStorage();
  await assert.rejects(() => configureNeonStorageCors({ storage, corsOrigin: "https://staging.example.test/path" }), /must be HTTPS/);
  assert.deepEqual(storage.calls, []);
});

test("manual CORS workflow requires explicit confirmation and uses only staging-scoped settings", async () => {
  const workflow = await readFile(new URL("../../.github/workflows/neon-storage-cors-configure.yml", import.meta.url), "utf8");
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /confirm_replace_bucket_cors/);
  assert.match(workflow, /inputs\.confirm_replace_bucket_cors == true/);
  assert.match(workflow, /github\.ref == 'refs\/heads\/fix\/neon-security-migration-integration-base'/);
  assert.match(workflow, /environment:\s*staging/);
  assert.match(workflow, /NEON_STORAGE_ENDPOINT:\s*\$\{\{\s*secrets\.NEON_STORAGE_ENDPOINT\s*\}\}/);
  assert.match(workflow, /NEON_STORAGE_REGION:\s*\$\{\{\s*vars\.NEON_STORAGE_REGION\s*\}\}/);
  assert.match(workflow, /NEON_STORAGE_ACCESS_KEY_ID:\s*\$\{\{\s*secrets\.NEON_STORAGE_ACCESS_KEY_ID\s*\}\}/);
  assert.match(workflow, /NEON_STORAGE_SECRET_ACCESS_KEY:\s*\$\{\{\s*secrets\.NEON_STORAGE_SECRET_ACCESS_KEY\s*\}\}/);
  assert.match(workflow, /NEON_STORAGE_BUCKET:\s*\$\{\{\s*vars\.NEON_STORAGE_BUCKET\s*\}\}/);
  assert.match(workflow, /NEON_STORAGE_CORS_ORIGIN:\s*\$\{\{\s*vars\.NEON_STORAGE_CORS_ORIGIN\s*\}\}/);
  assert.match(workflow, /cancel-in-progress:\s*false/);
  assert.match(workflow, /npm run configure:neon-storage-cors/);
});
