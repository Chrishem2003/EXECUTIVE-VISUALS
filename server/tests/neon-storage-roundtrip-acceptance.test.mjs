import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { runNeonStorageRoundtrip } from "../../scripts/verify-neon-storage-roundtrip.mjs";

function fakeStorage({ failVerify = false } = {}) {
  const objects = new Map();
  const calls = [];
  return {
    calls,
    endpoint: "https://storage.example.test",
    bucket: "bucket",
    async checkReadiness() {
      calls.push("readiness");
      return { ready: true, storage: "private", provider: "neon-object-storage" };
    },
    async createSignedUploadUrl(path, contentType, expiry, metadata) {
      calls.push("sign-upload");
      assert.equal(contentType, "text/plain");
      assert.equal(expiry, 120);
      assert.ok(metadata.ownerId && metadata.projectId && metadata.assetId);
      const headers = "content-type;host;if-none-match;x-amz-meta-asset-id;x-amz-meta-expected-size;x-amz-meta-owner-id;x-amz-meta-project-id";
      return "https://storage.example.test/bucket/" + path +
        "?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=test%2Fscope&X-Amz-Date=20261203T120000Z&X-Amz-Expires=120&X-Amz-SignedHeaders=" + encodeURIComponent(headers) +
        "&X-Amz-Signature=" + "a".repeat(64);
    },
    async verifyObject(path, expected) {
      calls.push("verify");
      if (failVerify) throw new Error("synthetic checksum mismatch");
      const bytes = objects.get(path);
      assert.ok(bytes);
      assert.equal(bytes.byteLength, expected.expectedSize);
      assert.equal(createHash("sha256").update(bytes).digest("hex"), expected.expectedSha256);
      return { path, size: bytes.byteLength, sha256: expected.expectedSha256 };
    },
    async createSignedUrl(path, expiry) {
      calls.push("sign-download");
      assert.ok(objects.has(path));
      return "https://storage.example.test/bucket/" + path +
        "?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=test%2Fscope&X-Amz-Date=20261203T120000Z&X-Amz-Expires=" + expiry +
        "&X-Amz-SignedHeaders=host&X-Amz-Signature=" + "a".repeat(64);
    },
    async remove(path) {
      calls.push("remove");
      objects.delete(path);
      return true;
    },
    objects
  };
}

function fetchFor(storage, { anonymousStatus = 403, allowOrigin = "https://staging.example.test", duplicatePutStatus = 412 } = {}) {
  let putCount = 0;
  return async (url, options = {}) => {
    const parsed = new URL(url);
    if (options.method === "OPTIONS") {
      storage.calls.push("cors-preflight");
      assert.equal(options.headers.Origin, "https://staging.example.test");
      assert.equal(options.headers["Access-Control-Request-Method"], "PUT");
      return {
        ok: true, status: 200,
        headers: { get(name) {
          const values = {
            "access-control-allow-origin": allowOrigin,
            "access-control-allow-methods": "GET, PUT, HEAD",
            "access-control-allow-headers": "content-type, if-none-match, x-amz-meta-asset-id, x-amz-meta-expected-size, x-amz-meta-owner-id, x-amz-meta-project-id"
          };
          return values[name.toLowerCase()] || null;
        } }
      };
    }
    if (options.method === "PUT") {
      storage.calls.push("presigned-put");
      assert.equal(options.redirect, "error");
      assert.equal(options.headers["if-none-match"], "*");
      assert.equal(options.headers["content-type"], "text/plain");
      const path = parsed.pathname.split("/").slice(2).join("/");
      putCount += 1;
      if (putCount > 1) {
        if (duplicatePutStatus >= 200 && duplicatePutStatus < 300) {
          storage.objects.set(path, Buffer.from(options.body));
        }
        return { ok: duplicatePutStatus >= 200 && duplicatePutStatus < 300, status: duplicatePutStatus };
      }
      storage.objects.set(path, Buffer.from(options.body));
      return { ok: true, status: 200 };
    }
    if (!parsed.searchParams.has("X-Amz-Signature")) {
      storage.calls.push("anonymous-get");
      return { ok: anonymousStatus, status: anonymousStatus };
    }
    storage.calls.push("presigned-get");
    const path = parsed.pathname.split("/").slice(2).join("/");
    const bytes = storage.objects.get(path);
    return { ok: Boolean(bytes), status: bytes ? 200 : 404, arrayBuffer: async () => bytes };
  };
}

test("Neon acceptance verifies signed browser upload, anonymous denial, authenticated read, signed download and cleanup", async () => {
  const storage = fakeStorage();
  const result = await runNeonStorageRoundtrip({ storage, fetchImpl: fetchFor(storage), corsOrigin: "https://staging.example.test" });
  assert.deepEqual({
    ready: result.ready,
    provider: result.provider,
    privacy: result.privacy,
    corsPreflightVerified: result.corsPreflightVerified,
    signedUploadVerified: result.signedUploadVerified,
    conditionalPutVerified: result.conditionalPutVerified,
    anonymousReadDenied: result.anonymousReadDenied,
    authenticatedReadVerified: result.authenticatedReadVerified,
    presignedDownloadVerified: result.presignedDownloadVerified,
    checksumVerified: result.checksumVerified,
    cleanupPending: result.cleanupPending,
    cleanupVerified: result.cleanupVerified
  }, {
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
    cleanupPending: false,
    cleanupVerified: true
  });
  assert.equal(result.schemaVersion, 1);
  assert.equal(result.endpoint, storage.endpoint);
  assert.equal(result.bucket, storage.bucket);
  assert.equal(result.corsOrigin, "https://staging.example.test");
  assert.ok(Number.isFinite(Date.parse(result.verifiedAt)));
  assert.deepEqual(storage.calls, [
    "readiness", "cors-preflight", "sign-upload", "presigned-put", "presigned-put", "anonymous-get",
    "verify", "sign-download", "presigned-get", "remove"
  ]);
  assert.equal(storage.objects.size, 0);
});

test("Neon acceptance removes its temporary object when authenticated read-back fails", async () => {
  const storage = fakeStorage({ failVerify: true });
  await assert.rejects(
    () => runNeonStorageRoundtrip({ storage, fetchImpl: fetchFor(storage), corsOrigin: "https://staging.example.test" }),
    /synthetic checksum mismatch/
  );
  assert.equal(storage.calls.at(-1), "remove");
  assert.equal(storage.objects.size, 0);
});

test("Neon acceptance refuses a bucket that is not confirmed private", async () => {
  const storage = fakeStorage();
  storage.checkReadiness = async () => ({ ready: true, storage: "public" });
  await assert.rejects(
    () => runNeonStorageRoundtrip({ storage, fetchImpl: fetchFor(storage), corsOrigin: "https://staging.example.test" }),
    /private bucket/
  );
  assert.deepEqual(storage.calls, []);
});

test("Neon acceptance fails closed when anonymous GET can read the object", async () => {
  const storage = fakeStorage();
  await assert.rejects(
    () => runNeonStorageRoundtrip({ storage, fetchImpl: fetchFor(storage, { anonymousStatus: 200 }), corsOrigin: "https://staging.example.test" }),
    /readable without authorization/
  );
  assert.equal(storage.calls.at(-1), "remove");
  assert.equal(storage.objects.size, 0);
});

test("Neon acceptance rejects a non-HTTPS signed upload URL before transferring bytes", async () => {
  const storage = fakeStorage();
  storage.createSignedUploadUrl = async path => {
    storage.calls.push("sign-upload");
    return "http://storage.example.test/bucket/" + path + "?X-Amz-Expires=120";
  };
  let requests = 0;
  const forward = fetchFor(storage);
  await assert.rejects(
    () => runNeonStorageRoundtrip({ storage, corsOrigin: "https://staging.example.test", fetchImpl: async (url, options = {}) => {
      if (options.method !== "OPTIONS") requests += 1;
      return forward(url, options);
    } }),
    /signed URL outside the configured private endpoint/
  );
  assert.equal(requests, 0);
  assert.equal(storage.calls.at(-1), "sign-upload");
  assert.equal(storage.objects.size, 0);
});

test("Neon acceptance refuses a signed download URL on an unconfigured HTTPS host", async () => {
  const storage = fakeStorage();
  storage.createSignedUrl = async path => {
    storage.calls.push("sign-download");
    return "https://attacker.example.test/bucket/" + path +
      "?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=test%2Fscope&X-Amz-Date=20261203T120000Z&X-Amz-Expires=120&X-Amz-SignedHeaders=host&X-Amz-Signature=" + "a".repeat(64);
  };
  let downloads = 0;
  const forward = fetchFor(storage);
  await assert.rejects(
    () => runNeonStorageRoundtrip({ storage, fetchImpl: async (url, options = {}) => {
      if (new URL(url).hostname === "attacker.example.test") {
        downloads += 1;
        throw new Error("must not fetch an untrusted host");
      }
      return forward(url, options);
    }, corsOrigin: "https://staging.example.test" }),
    /signed URL outside the configured private endpoint/
  );
  assert.equal(downloads, 0);
  assert.equal(storage.calls.at(-1), "remove");
  assert.equal(storage.objects.size, 0);
});

test("Neon acceptance cleans up after an ambiguous presigned upload transport failure", async () => {
  const storage = fakeStorage();
  const fetchImpl = async (url, options = {}) => {
    if (options.method === "PUT") {
      const path = new URL(url).pathname.split("/").slice(2).join("/");
      storage.objects.set(path, Buffer.from(options.body));
      throw new Error("connection dropped after remote acceptance");
    }
    return fetchFor(storage)(url, options);
  };
  await assert.rejects(
    () => runNeonStorageRoundtrip({ storage, fetchImpl, corsOrigin: "https://staging.example.test" }),
    /connection dropped after remote acceptance/
  );
  assert.equal(storage.calls.at(-1), "remove");
  assert.equal(storage.objects.size, 0);
});

test("Neon acceptance fails if temporary object deletion is not confirmed", async () => {
  const storage = fakeStorage();
  storage.remove = async () => { storage.calls.push("remove"); return false; };
  await assert.rejects(
    () => runNeonStorageRoundtrip({ storage, fetchImpl: fetchFor(storage), corsOrigin: "https://staging.example.test" }),
    /could not be deleted/
  );
  assert.equal(storage.calls.at(-1), "remove");
  assert.equal(storage.objects.size, 1);
});


test("Neon acceptance refuses wildcard or mismatched CORS origins before issuing upload capability", async () => {
  const storage = fakeStorage();
  await assert.rejects(
    () => runNeonStorageRoundtrip({
      storage,
      fetchImpl: fetchFor(storage, { allowOrigin: "*" }),
      corsOrigin: "https://staging.example.test"
    }),
    /CORS preflight did not explicitly allow/
  );
  assert.deepEqual(storage.calls, ["readiness", "cors-preflight"]);
  assert.equal(storage.objects.size, 0);
});

test("Neon acceptance requires an HTTPS origin rather than an arbitrary URL", async () => {
  const storage = fakeStorage();
  await assert.rejects(
    () => runNeonStorageRoundtrip({ storage, corsOrigin: "http://staging.example.test" }),
    /valid HTTPS staging application origin/
  );
  assert.deepEqual(storage.calls, []);
});


test("Neon acceptance rejects a second PUT that overwrites the first object", async () => {
  const storage = fakeStorage();
  await assert.rejects(
    () => runNeonStorageRoundtrip({
      storage,
      fetchImpl: fetchFor(storage, { duplicatePutStatus: 200 }),
      corsOrigin: "https://staging.example.test"
    }),
    /did not enforce create-only If-None-Match/
  );
  assert.equal(storage.calls.filter(call => call === "presigned-put").length, 2);
  assert.equal(storage.calls.at(-1), "remove");
  assert.equal(storage.objects.size, 0);
});

test("Neon acceptance requires HTTP 412 rather than treating arbitrary duplicate-write failures as proof", async () => {
  const storage = fakeStorage();
  await assert.rejects(
    () => runNeonStorageRoundtrip({
      storage,
      fetchImpl: fetchFor(storage, { duplicatePutStatus: 403 }),
      corsOrigin: "https://staging.example.test"
    }),
    /expected HTTP 412, received 403/
  );
  assert.equal(storage.calls.filter(call => call === "presigned-put").length, 2);
  assert.equal(storage.calls.at(-1), "remove");
  assert.equal(storage.objects.size, 0);
});


test("manual staging acceptance workflow supplies the required HTTPS CORS origin", async () => {
  const { readFile } = await import("node:fs/promises");
  const workflow = await readFile(new URL("../../.github/workflows/neon-storage-roundtrip-acceptance.yml", import.meta.url), "utf8");
  assert.match(workflow, /environment:\s*staging/);
  assert.match(workflow, /NEON_STORAGE_CORS_ORIGIN:\s*\$\{\{\s*vars\.NEON_STORAGE_CORS_ORIGIN\s*\}\}/);
  assert.match(workflow, /NEON_STORAGE_ENDPOINT:\s*\$\{\{\s*secrets\.NEON_STORAGE_ENDPOINT\s*\}\}/);
  assert.match(workflow, /NEON_STORAGE_ACCESS_KEY_ID:\s*\$\{\{\s*secrets\.NEON_STORAGE_ACCESS_KEY_ID\s*\}\}/);
  assert.match(workflow, /NEON_STORAGE_SECRET_ACCESS_KEY:\s*\$\{\{\s*secrets\.NEON_STORAGE_SECRET_ACCESS_KEY\s*\}\}/);
  assert.match(workflow, /cancel-in-progress:\s*false/);
});
