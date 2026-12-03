import { createHash, createHmac } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";

const DEFAULT_BUCKET = "executive-visuals-media";
const EMPTY_SHA256 = createHash("sha256").update("").digest("hex");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MIME_TYPES = new Set([
  "image/jpeg", "image/png", "image/webp", "image/gif",
  "video/mp4", "video/webm", "video/quicktime", "video/x-matroska",
  "audio/mpeg", "audio/wav", "audio/x-wav", "audio/mp4", "audio/ogg",
  "application/pdf", "text/plain", "text/vtt", "application/json"
]);

function awsEncode(value) {
  return encodeURIComponent(String(value)).replace(/[!'()*]/g, char => "%" + char.charCodeAt(0).toString(16).toUpperCase());
}

function matchesMediaSignature(contentType, bytes) {
  const starts = (...values) => values.every((value, index) => bytes[index] === value);
  const ascii = (offset, value) => bytes.subarray(offset, offset + value.length).toString("ascii") === value;
  switch (contentType) {
    case "image/jpeg": return starts(0xff, 0xd8, 0xff);
    case "image/png": return starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    case "image/webp": return bytes.length >= 12 && ascii(0, "RIFF") && ascii(8, "WEBP");
    case "image/gif": return ascii(0, "GIF87a") || ascii(0, "GIF89a");
    case "video/mp4":
    case "video/quicktime":
    case "audio/mp4": return bytes.length >= 8 && ascii(4, "ftyp");
    case "video/webm":
    case "video/x-matroska": return starts(0x1a, 0x45, 0xdf, 0xa3);
    case "audio/wav":
    case "audio/x-wav": return bytes.length >= 12 && ascii(0, "RIFF") && ascii(8, "WAVE");
    case "audio/ogg": return ascii(0, "OggS");
    case "audio/mpeg": return ascii(0, "ID3") || (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
    case "application/pdf": return ascii(0, "%PDF-");
    case "text/vtt": return ascii(0, "WEBVTT");
    case "text/plain": return bytes.length > 0 && !bytes.includes(0);
    case "application/json": return bytes.length > 0 && (bytes.toString("utf8").trimStart().startsWith("{") || bytes.toString("utf8").trimStart().startsWith("["));
    default: return false;
  }
}

function safeObjectPath(value) {
  if (typeof value !== "string" || value.length > 1024 || value.startsWith("/") || value.includes("\\")) {
    throw new Error("Neon object path is invalid.");
  }
  const parts = value.split("/");
  if (parts.length < 2 || parts.length > 12 || !UUID.test(parts[0]) ||
      parts.some(part => !part || part === "." || part === ".." || !/^[A-Za-z0-9._-]{1,180}$/.test(part))) {
    throw new Error("Neon object path must begin with a user or project UUID and contain safe path segments.");
  }
  return parts.map(awsEncode).join("/");
}

function safeBucket(value) {
  const bucket = String(value || DEFAULT_BUCKET).trim();
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket) || bucket.includes("..")) {
    throw new Error("NEON_STORAGE_BUCKET is invalid.");
  }
  return bucket;
}

function hmac(key, value, encoding) {
  const result = createHmac("sha256", key).update(value, "utf8");
  return encoding ? result.digest(encoding) : result.digest();
}

function signingKey(secret, date, region) {
  const dateKey = hmac("AWS4" + secret, date);
  const regionKey = hmac(dateKey, region);
  const serviceKey = hmac(regionKey, "s3");
  return hmac(serviceKey, "aws4_request");
}

function canonicalQuery(entries) {
  return [...entries]
    .map(([key, value]) => [awsEncode(key), awsEncode(value)])
    .sort(([ak, av], [bk, bv]) => ak < bk ? -1 : ak > bk ? 1 : av < bv ? -1 : av > bv ? 1 : 0)
    .map(([key, value]) => key + "=" + value)
    .join("&");
}

function endpointOrigin(value) {
  let parsed;
  try { parsed = new URL(value); } catch { throw new Error("NEON_STORAGE_ENDPOINT must be a valid absolute URL."); }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== "/") {
    throw new Error("NEON_STORAGE_ENDPOINT must be an HTTPS origin without credentials, path, query or fragment.");
  }
  return parsed.origin;
}

export function createNeonObjectStorage({
  endpoint = process.env.NEON_STORAGE_ENDPOINT || process.env.AWS_ENDPOINT_URL_S3,
  region = process.env.NEON_STORAGE_REGION || process.env.AWS_REGION,
  accessKeyId = process.env.NEON_STORAGE_ACCESS_KEY_ID || process.env.AWS_ACCESS_KEY_ID,
  secretAccessKey = process.env.NEON_STORAGE_SECRET_ACCESS_KEY || process.env.AWS_SECRET_ACCESS_KEY,
  bucket = process.env.NEON_STORAGE_BUCKET || DEFAULT_BUCKET,
  fetchImpl = globalThis.fetch,
  timeoutMs = 30000,
  maxBytes = 250 * 1024 * 1024,
  clock = () => new Date()
} = {}) {
  const base = endpointOrigin(String(endpoint || "").trim());
  const signingRegion = String(region || "").trim().toLowerCase();
  const keyId = String(accessKeyId || "").trim();
  const secret = String(secretAccessKey || "");
  const bucketName = safeBucket(bucket);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+){2,3}$/.test(signingRegion)) throw new Error("NEON_STORAGE_REGION must be a Neon Object Storage region such as us-east-2.");
  if (!/^[A-Za-z0-9_-]{8,256}$/.test(keyId) || secret.length < 16 || secret.length > 512) {
    throw new Error("Neon Object Storage credentials are missing or invalid.");
  }
  if (typeof fetchImpl !== "function") throw new Error("Neon Object Storage requires a fetch implementation.");
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 120000) throw new Error("Neon storage timeout must be between 1000 and 120000 milliseconds.");
  if (!Number.isInteger(maxBytes) || maxBytes < 1 || maxBytes > 1024 * 1024 * 1024) throw new Error("Neon storage size limit is invalid.");
  if (typeof clock !== "function") throw new Error("Neon storage clock must be a function.");

  const host = new URL(base).host;
  const bucketPath = "/" + awsEncode(bucketName);

  function timestamp() {
    const now = clock();
    if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new Error("Neon signing clock returned an invalid date.");
    const iso = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
    return { amzDate: iso, date: iso.slice(0, 8) };
  }

  function objectPath(value) {
    return bucketPath + "/" + safeObjectPath(value);
  }

  function signedHeaders({ method, path, query = new Map(), payloadHash, contentType = null, extraHeaders = {} }) {
    const { amzDate, date } = timestamp();
    const headers = {
      host,
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate
    };
    if (contentType) headers["content-type"] = contentType;
    for (const [name, value] of Object.entries(extraHeaders)) {
      const normalizedName = String(name).toLowerCase();
      if (!/^[a-z0-9-]+$/.test(normalizedName) || typeof value !== "string" || !value.trim()) {
        throw new Error("Neon Object Storage request contains an invalid additional signed header.");
      }
      headers[normalizedName] = value.trim();
    }
    const canonicalHeaders = Object.keys(headers).sort().map(name => name + ":" + headers[name].trim() + "\n").join("");
    const signedHeaderNames = Object.keys(headers).sort().join(";");
    const canonicalRequest = [
      method, path, canonicalQuery(query), canonicalHeaders, signedHeaderNames, payloadHash
    ].join("\n");
    const scope = date + "/" + signingRegion + "/s3/aws4_request";
    const stringToSign = [
      "AWS4-HMAC-SHA256", amzDate, scope,
      createHash("sha256").update(canonicalRequest).digest("hex")
    ].join("\n");
    const signature = hmac(signingKey(secret, date, signingRegion), stringToSign, "hex");
    return {
      amzDate,
      headers: {
        ...(contentType ? { "content-type": contentType } : {}),
        "x-amz-content-sha256": payloadHash,
        "x-amz-date": amzDate,
        authorization: "AWS4-HMAC-SHA256 Credential=" + keyId + "/" + scope +
          ", SignedHeaders=" + signedHeaderNames + ", Signature=" + signature
      }
    };
  }

  async function request(method, path, {
    query = new Map(), payloadHash = EMPTY_SHA256, contentType = null, extraHeaders = {}, body = null, contentLength = null,
    signal = null, acceptNotFound = false
  } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const combinedSignal = signal ? AbortSignal.any([controller.signal, signal]) : controller.signal;
    try {
      const signed = signedHeaders({ method, path, query, payloadHash, contentType, extraHeaders });
      if (contentLength !== null) signed.headers["content-length"] = String(contentLength);
      const queryString = query.size ? "?" + canonicalQuery(query) : "";
      const response = await fetchImpl(base + path + queryString, {
        method,
        headers: signed.headers,
        ...(body === null ? {} : { body }),
        ...(body && typeof body.pipe !== "function" ? {} : body ? { duplex: "half" } : {}),
        signal: combinedSignal
      });
      if (!response.ok && !(acceptNotFound && response.status === 404)) {
        const error = new Error("Neon Object Storage request failed (HTTP " + response.status + ").");
        error.code = "NEON_STORAGE_HTTP_" + response.status;
        error.status = response.status;
        throw error;
      }
      return response;
    } catch (error) {
      if (signal?.aborted) {
        const cancelled = new Error("Neon media upload was cancelled.");
        cancelled.code = "NEON_STORAGE_ABORTED";
        throw cancelled;
      }
      if (error?.name === "AbortError") {
        const timeout = new Error("Neon Object Storage request timed out.");
        timeout.code = "NEON_STORAGE_TIMEOUT";
        throw timeout;
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  async function digestFile(filePath) {
    const before = await stat(filePath);
    if (!before.isFile() || before.size < 1 || before.size > maxBytes) {
      throw new Error("Neon media file is empty or exceeds the configured size limit.");
    }
    const digest = createHash("sha256");
    let size = 0;
    for await (const chunk of createReadStream(filePath)) {
      size += chunk.length;
      if (size > maxBytes) throw Object.assign(new Error("Neon media file exceeds the configured size limit."), { code: "NEON_STORAGE_TOO_LARGE" });
      digest.update(chunk);
    }
    const after = await stat(filePath);
    if (size !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs) {
      throw new Error("Neon media file changed while its checksum was calculated.");
    }
    return { size, sha256: digest.digest("hex"), mtimeMs: before.mtimeMs };
  }

  return Object.freeze({
    bucket: bucketName,
    endpoint: base,

    async checkReadiness() {
      await request("HEAD", bucketPath);
      return { ready: true, storage: "private", provider: "neon-object-storage", bucket: bucketName };
    },

    async getBucketCorsConfiguration() {
      const response = await request("GET", bucketPath, { query: new Map([["cors", ""]]) });
      return response.text();
    },

    async putBucketCorsConfiguration({ origin } = {}) {
      let parsed;
      try { parsed = new URL(String(origin || "")); } catch { throw new Error("NEON_STORAGE_CORS_ORIGIN must be a valid HTTPS origin."); }
      if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash) {
        throw new Error("NEON_STORAGE_CORS_ORIGIN must be an HTTPS origin without credentials, path, query or fragment.");
      }
      const allowedOrigin = parsed.origin;
      const xml = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<CORSConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/">',
        '  <CORSRule>',
        '    <AllowedOrigin>' + allowedOrigin + '</AllowedOrigin>',
        '    <AllowedMethod>GET</AllowedMethod>',
        '    <AllowedMethod>HEAD</AllowedMethod>',
        '    <AllowedMethod>PUT</AllowedMethod>',
        '    <AllowedHeader>content-type</AllowedHeader>',
        '    <AllowedHeader>if-none-match</AllowedHeader>',
        '    <AllowedHeader>x-amz-meta-asset-id</AllowedHeader>',
        '    <AllowedHeader>x-amz-meta-expected-size</AllowedHeader>',
        '    <AllowedHeader>x-amz-meta-owner-id</AllowedHeader>',
        '    <AllowedHeader>x-amz-meta-project-id</AllowedHeader>',
        '    <ExposeHeader>ETag</ExposeHeader>',
        '    <MaxAgeSeconds>300</MaxAgeSeconds>',
        '  </CORSRule>',
        '</CORSConfiguration>'
      ].join("\n");
      const payloadHash = createHash("sha256").update(xml).digest("hex");
      const contentMd5 = createHash("md5").update(xml).digest("base64");
      await request("PUT", bucketPath, {
        query: new Map([["cors", ""]]),
        payloadHash,
        contentType: "application/xml",
        extraHeaders: { "content-md5": contentMd5 },
        body: xml,
        contentLength: Buffer.byteLength(xml)
      });
      return { bucket: bucketName, origin: allowedOrigin };
    },

    async upload(path, bytes, contentType) {
      const safePath = objectPath(path);
      if (!MIME_TYPES.has(contentType)) throw new Error("Unsupported Neon media content type.");
      if (!(bytes instanceof Uint8Array) || bytes.byteLength < 1 || bytes.byteLength > maxBytes) {
        throw new Error("Neon media bytes are empty or exceed the configured size limit.");
      }
      const payloadHash = createHash("sha256").update(bytes).digest("hex");
      await request("PUT", safePath, {
        payloadHash, contentType, body: bytes, contentLength: bytes.byteLength
      });
      return { bucket: bucketName, path, size: bytes.byteLength, contentType };
    },

    async uploadFile(path, filePath, contentType, { signal = null } = {}) {
      const safePath = objectPath(path);
      if (!MIME_TYPES.has(contentType)) throw new Error("Unsupported Neon media content type.");
      const file = await digestFile(filePath);
      const beforeUpload = await stat(filePath);
      if (beforeUpload.size !== file.size || beforeUpload.mtimeMs !== file.mtimeMs) {
        throw new Error("Neon media file changed before upload.");
      }
      await request("PUT", safePath, {
        payloadHash: file.sha256, contentType, body: createReadStream(filePath),
        contentLength: file.size, signal
      });
      const afterUpload = await stat(filePath);
      if (afterUpload.size !== file.size || afterUpload.mtimeMs !== file.mtimeMs) {
        throw new Error("Neon media file changed while it was uploaded.");
      }
      return { bucket: bucketName, path, size: file.size, sha256: file.sha256, contentType };
    },

    async createSignedUploadUrl(path, contentType, expiresIn = 300, metadata = {}) {
      const safePath = objectPath(path);
      if (!MIME_TYPES.has(contentType)) throw new Error("Unsupported Neon media content type.");
      if (!Number.isInteger(expiresIn) || expiresIn < 30 || expiresIn > 900) {
        throw new Error("Neon upload URL expiry must be between 30 and 900 seconds.");
      }
      if (!metadata || !UUID.test(String(metadata.ownerId || "")) || !UUID.test(String(metadata.projectId || "")) ||
          !UUID.test(String(metadata.assetId || "")) || !Number.isSafeInteger(metadata.expectedSize) ||
          metadata.expectedSize < 1 || metadata.expectedSize > maxBytes) {
        throw new Error("Neon upload metadata must bind owner, project, asset and expected size.");
      }
      const signedHeadersMap = new Map([
        ["content-type", contentType.trim()],
        ["host", host],
        ["if-none-match", "*"],
        ["x-amz-meta-asset-id", metadata.assetId],
        ["x-amz-meta-expected-size", String(metadata.expectedSize)],
        ["x-amz-meta-owner-id", metadata.ownerId],
        ["x-amz-meta-project-id", metadata.projectId]
      ]);
      const signedHeaderNames = [...signedHeadersMap.keys()].sort().join(";");
      const { amzDate, date } = timestamp();
      const scope = date + "/" + signingRegion + "/s3/aws4_request";
      const query = new Map([
        ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
        ["X-Amz-Credential", keyId + "/" + scope],
        ["X-Amz-Date", amzDate],
        ["X-Amz-Expires", String(expiresIn)],
        ["X-Amz-SignedHeaders", signedHeaderNames]
      ]);
      const canonicalHeaders = [...signedHeadersMap.keys()].sort().map(name => name + ":" + signedHeadersMap.get(name) + "\n").join("");
      const canonicalRequest = [
        "PUT", safePath, canonicalQuery(query), canonicalHeaders, signedHeaderNames, "UNSIGNED-PAYLOAD"
      ].join("\n");
      const stringToSign = [
        "AWS4-HMAC-SHA256", amzDate, scope,
        createHash("sha256").update(canonicalRequest).digest("hex")
      ].join("\n");
      query.set("X-Amz-Signature", hmac(signingKey(secret, date, signingRegion), stringToSign, "hex"));
      return base + safePath + "?" + canonicalQuery(query);
    },

    async createSignedUrl(path, expiresIn = 300) {
      const safePath = objectPath(path);
      if (!Number.isInteger(expiresIn) || expiresIn < 30 || expiresIn > 3600) {
        throw new Error("Neon signed URL expiry must be between 30 and 3600 seconds.");
      }
      const { amzDate, date } = timestamp();
      const scope = date + "/" + signingRegion + "/s3/aws4_request";
      const query = new Map([
        ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
        ["X-Amz-Credential", keyId + "/" + scope],
        ["X-Amz-Date", amzDate],
        ["X-Amz-Expires", String(expiresIn)],
        ["X-Amz-SignedHeaders", "host"]
      ]);
      const canonicalRequest = [
        "GET", safePath, canonicalQuery(query), "host:" + host + "\n", "host", "UNSIGNED-PAYLOAD"
      ].join("\n");
      const stringToSign = [
        "AWS4-HMAC-SHA256", amzDate, scope,
        createHash("sha256").update(canonicalRequest).digest("hex")
      ].join("\n");
      query.set("X-Amz-Signature", hmac(signingKey(secret, date, signingRegion), stringToSign, "hex"));
      return base + safePath + "?" + canonicalQuery(query);
    },

    async verifyObject(path, { expectedSize, expectedSha256, contentType, expectedMetadata = {} } = {}) {
      const safePath = objectPath(path);
      if (!Number.isSafeInteger(expectedSize) || expectedSize < 1 || expectedSize > maxBytes) {
        throw new Error("Neon object verification size is invalid.");
      }
      if (typeof expectedSha256 !== "string" || !/^[a-f0-9]{64}$/i.test(expectedSha256)) {
        throw new Error("Neon object verification SHA-256 is invalid.");
      }
      if (contentType !== undefined && !MIME_TYPES.has(contentType)) throw new Error("Neon object verification content type is invalid.");
      const response = await request("GET", safePath);
      const actualType = response.headers?.get?.("content-type")?.split(";")[0]?.trim().toLowerCase() || null;
      const lengthHeader = response.headers?.get?.("content-length");
      const actualLength = lengthHeader === null || lengthHeader === undefined || lengthHeader === "" ? null : Number(lengthHeader);
      if (actualLength !== null && Number.isFinite(actualLength) && actualLength !== expectedSize) {
        throw Object.assign(new Error("Neon object size does not match the upload receipt."), { code: "NEON_OBJECT_SIZE_MISMATCH" });
      }
      if (contentType && actualType !== contentType) {
        throw Object.assign(new Error("Neon object media type does not match the upload reservation."), { code: "NEON_OBJECT_MEDIA_TYPE_MISMATCH" });
      }
      if (expectedMetadata && typeof expectedMetadata === "object") {
        for (const [name, value] of Object.entries(expectedMetadata)) {
          if (!["ownerId","projectId","assetId","expectedSize"].includes(name) || response.headers?.get?.("x-amz-meta-" + name.replace(/[A-Z]/g, letter => "-" + letter.toLowerCase())) !== String(value)) {
            throw Object.assign(new Error("Neon object upload metadata does not match its authorized reservation."), { code: "NEON_OBJECT_METADATA_MISMATCH" });
          }
        }
      }
      const digest = createHash("sha256");
      const prefix = [];
      let prefixBytes = 0;
      let size = 0;
      if (!response.body) throw new Error("Neon object verification response has no body.");
      for await (const chunk of response.body) {
        const part = Buffer.from(chunk);
        if (prefixBytes < 32) {
          const take = part.subarray(0, 32 - prefixBytes);
          prefix.push(take);
          prefixBytes += take.length;
        }
        size += part.length;
        if (size > expectedSize || size > maxBytes) throw Object.assign(new Error("Neon object exceeds the expected size."), { code: "NEON_OBJECT_SIZE_MISMATCH" });
        digest.update(part);
      }
      if (size !== expectedSize) throw Object.assign(new Error("Neon object size does not match the upload receipt."), { code: "NEON_OBJECT_SIZE_MISMATCH" });
      if (contentType && !matchesMediaSignature(contentType, Buffer.concat(prefix))) {
        throw Object.assign(new Error("Neon object bytes do not match the declared media type."), { code: "NEON_OBJECT_CONTENT_SIGNATURE_MISMATCH" });
      }
      const sha256 = digest.digest("hex");
      if (sha256 !== expectedSha256.toLowerCase()) throw Object.assign(new Error("Neon object SHA-256 does not match the upload receipt."), { code: "NEON_OBJECT_SHA256_MISMATCH" });
      return { bucket: bucketName, path, size, sha256, contentType: actualType };
    },

    async remove(path) {
      await request("DELETE", objectPath(path), { acceptNotFound: true });
      return true;
    }
  });
}
