import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA256 = /^[a-f0-9]{64}$/i;
const MAX_OBJECTS = 10000;
const MAX_TOTAL_BYTES = 10 * 1024 * 1024 * 1024;
const MAX_OBJECT_BYTES = 1024 * 1024 * 1024;

function validateObjectPath(value) {
  if (typeof value !== "string" || value.length > 1024 || value.startsWith("/") || value.includes("\\")) {
    throw new Error("Media backup object path is invalid.");
  }
  const parts = value.split("/");
  if (parts.length < 2 || parts.length > 12 || !UUID.test(parts[0]) ||
      parts.some(part => !part || part === "." || part === ".." || !/^[A-Za-z0-9._-]{1,180}$/.test(part))) {
    throw new Error("Media backup object path must be UUID-scoped and contain safe path segments.");
  }
  return value;
}

function validateAdapter(adapter, methods, label) {
  if (!adapter || typeof adapter.checkReadiness !== "function") throw new Error(label + " storage adapter is required.");
  for (const method of methods) {
    if (typeof adapter[method] !== "function") throw new Error(label + " storage adapter must implement " + method + "().");
  }
}

function validateManifest(manifest) {
  if (!manifest || manifest.schemaVersion !== 1 || manifest.backupType !== "executive-visuals-media-offsite" ||
      !UUID.test(String(manifest.backupId || "")) || !Array.isArray(manifest.objects) ||
      manifest.objects.length > MAX_OBJECTS || !manifest.source?.provider || !manifest.destination?.provider) {
    throw new Error("Media backup manifest schema is invalid.");
  }
  let totalBytes = 0;
  const seenSource = new Set();
  const seenDestination = new Set();
  for (const item of manifest.objects) {
    validateObjectPath(item.sourcePath);
    validateObjectPath(item.backupPath);
    if (item.backupPath !== manifest.backupId + "/" + item.sourcePath) {
      throw new Error("Media backup manifest contains an object outside its immutable backup run prefix.");
    }
    if (seenSource.has(item.sourcePath) || seenDestination.has(item.backupPath) ||
        !Number.isSafeInteger(item.size) || item.size < 1 || item.size > MAX_OBJECT_BYTES ||
        !SHA256.test(String(item.sha256 || "")) ||
        typeof item.sourceEtag !== "string" || item.sourceEtag.length < 1 || item.sourceEtag.length > 256 ||
        typeof item.contentType !== "string" || item.contentType.length > 128) {
      throw new Error("Media backup manifest contains an invalid or duplicate object receipt.");
    }
    seenSource.add(item.sourcePath);
    seenDestination.add(item.backupPath);
    totalBytes += item.size;
    if (!Number.isSafeInteger(totalBytes) || totalBytes > MAX_TOTAL_BYTES) {
      throw new Error("Media backup manifest exceeds the supported total size.");
    }
  }
  if (!Number.isFinite(Date.parse(manifest.createdAt)) || !Number.isFinite(Date.parse(manifest.completedAt)) ||
      Date.parse(manifest.completedAt) < Date.parse(manifest.createdAt)) {
    throw new Error("Media backup manifest timestamps are invalid.");
  }
  if (manifest.objectCount !== manifest.objects.length || manifest.totalBytes !== totalBytes) {
    throw new Error("Media backup manifest totals do not match its object receipts.");
  }
  return manifest;
}

function errorCode(error, prefix) {
  return typeof error?.code === "string" && /^[A-Z0-9_]{1,100}$/.test(error.code)
    ? error.code : prefix + "_FAILED";
}

export async function runMediaOffsiteBackup({
  sourceStorage,
  destinationStorage,
  backupId = randomUUID(),
  now = () => new Date(),
  maxObjects = MAX_OBJECTS,
  maxTotalBytes = MAX_TOTAL_BYTES,
  signal = null
} = {}) {
  if (!UUID.test(String(backupId))) throw new Error("Media backup ID must be a UUID.");
  if (!Number.isInteger(maxObjects) || maxObjects < 1 || maxObjects > MAX_OBJECTS ||
      !Number.isSafeInteger(maxTotalBytes) || maxTotalBytes < 1 || maxTotalBytes > MAX_TOTAL_BYTES) {
    throw new Error("Media backup safety limits are invalid.");
  }
  validateAdapter(sourceStorage, ["listObjects", "headObject", "downloadFile"], "Source");
  validateAdapter(destinationStorage, ["uploadFile", "upload", "verifyObject", "remove"], "Destination");
  const startedAt = now();
  if (!(startedAt instanceof Date) || !Number.isFinite(startedAt.getTime())) throw new Error("Media backup clock is invalid.");
  const tempDir = await mkdtemp(join(tmpdir(), "ev-media-backup-"));
  const uploaded = [];
  let manifestPath = null;
  let primaryError = null;
  let cleanupErrors = [];
  let manifest = null;
  try {
    const [sourceReady, destinationReady] = await Promise.all([
      sourceStorage.checkReadiness(), destinationStorage.checkReadiness()
    ]);
    if (sourceReady?.ready !== true || sourceReady?.storage !== "private" ||
        destinationReady?.ready !== true || destinationReady?.storage !== "private") {
      throw new Error("Both source and destination must confirm private storage readiness.");
    }
    if (sourceReady.provider === destinationReady.provider && sourceReady.bucket === destinationReady.bucket) {
      throw new Error("Offsite backup source and destination must be independent storage providers or buckets.");
    }
    const inventory = await sourceStorage.listObjects({ maxObjects, signal });
    if (!Array.isArray(inventory) || inventory.length > maxObjects) throw new Error("Source storage inventory is invalid or exceeds the object limit.");
    const seen = new Set();
    let totalBytes = 0;
    const receipts = [];
    for (let index = 0; index < inventory.length; index += 1) {
      if (signal?.aborted) throw Object.assign(new Error("Media backup was cancelled."), { code: "MEDIA_BACKUP_ABORTED" });
      const item = inventory[index];
      const sourcePath = validateObjectPath(item?.path);
      if (sourcePath.split("/").length > 11) throw new Error("Source object path is too deep for an immutable offsite backup prefix.");
      if (seen.has(sourcePath)) throw new Error("Source storage returned a duplicate object path.");
      seen.add(sourcePath);
      if (!Number.isSafeInteger(item.size) || item.size < 1 || item.size > MAX_OBJECT_BYTES) {
        throw new Error("Source inventory contains an empty or oversized object.");
      }
      totalBytes += item.size;
      if (!Number.isSafeInteger(totalBytes) || totalBytes > maxTotalBytes) {
        throw Object.assign(new Error("Media backup exceeded its configured total byte limit."), { code: "MEDIA_BACKUP_SIZE_LIMIT" });
      }
      if (typeof item.etag !== "string" || !item.etag) throw new Error("Source inventory omitted the object ETag required for a consistent backup snapshot.");
      const before = await sourceStorage.headObject(sourcePath);
      if (before?.exists !== true || before.size !== item.size || before.etag !== item.etag) {
        throw Object.assign(new Error("Source object changed after inventory or its current version could not be verified."), { code: "MEDIA_BACKUP_SOURCE_VERSION_CHANGED" });
      }
      const localPath = join(tempDir, String(index).padStart(8, "0") + ".blob");
      const downloaded = await sourceStorage.downloadFile(sourcePath, localPath, { signal });
      const after = await sourceStorage.headObject(sourcePath);
      if (after?.exists !== true || after.size !== item.size || after.etag !== before.etag) {
        throw Object.assign(new Error("Source object changed while its backup bytes were being read."), { code: "MEDIA_BACKUP_SOURCE_VERSION_CHANGED" });
      }
      if (downloaded.size !== item.size || !SHA256.test(String(downloaded.sha256 || "")) ||
          typeof downloaded.contentType !== "string" || downloaded.contentType.length > 128) {
        throw new Error("Source download receipt does not match the inventory.");
      }
      const backupPath = backupId + "/" + sourcePath;
      uploaded.push(backupPath);
      const uploadedReceipt = await destinationStorage.uploadFile(backupPath, localPath, downloaded.contentType, { signal });
      if (uploadedReceipt.size !== downloaded.size || uploadedReceipt.sha256 !== downloaded.sha256) {
        throw new Error("Offsite backup upload receipt does not match the source checksum.");
      }
      const verified = await destinationStorage.verifyObject(backupPath, {
        expectedSize: downloaded.size,
        expectedSha256: downloaded.sha256,
        contentType: downloaded.contentType,
        signal
      });
      if (verified.size !== downloaded.size || verified.sha256 !== downloaded.sha256) {
        throw new Error("Offsite backup read-back verification failed.");
      }
      receipts.push({
        sourcePath, backupPath, sourceEtag: item.etag, size: downloaded.size,
        sha256: downloaded.sha256, contentType: downloaded.contentType
      });
    }
    const completedAt = now();
    manifest = validateManifest({
      schemaVersion: 1,
      backupType: "executive-visuals-media-offsite",
      backupId,
      createdAt: startedAt.toISOString(),
      completedAt: completedAt.toISOString(),
      source: { provider: sourceReady.provider, bucket: sourceReady.bucket },
      destination: { provider: destinationReady.provider, bucket: destinationReady.bucket },
      objectCount: receipts.length,
      totalBytes,
      checksumAlgorithm: "SHA-256",
      verification: "destination-readback",
      objects: receipts
    });
    const bytes = Buffer.from(JSON.stringify(manifest, null, 2) + "\n");
    const manifestSha256 = createHash("sha256").update(bytes).digest("hex");
    manifestPath = backupId + "/" + backupId + "/manifest.json";
    uploaded.push(manifestPath);
    await destinationStorage.upload(manifestPath, bytes, "application/json");
    const verifiedManifest = await destinationStorage.verifyObject(manifestPath, {
      expectedSize: bytes.byteLength,
      expectedSha256: manifestSha256,
      contentType: "application/json",
      signal
    });
    if (verifiedManifest.sha256 !== manifestSha256) throw new Error("Offsite backup manifest verification failed.");
    return Object.freeze({
      status: "verified",
      backupId,
      manifestPath,
      manifestSha256,
      objectCount: receipts.length,
      totalBytes,
      source: manifest.source,
      destination: manifest.destination,
      createdAt: manifest.createdAt,
      completedAt: manifest.completedAt,
      verification: "destination-readback"
    });
  } catch (error) {
    primaryError = error;
    for (const path of [...uploaded].reverse()) {
      try {
        if (await destinationStorage.remove(path) !== true) throw new Error("Backup cleanup was not confirmed.");
      } catch (cleanupError) {
        cleanupErrors.push(errorCode(cleanupError, "MEDIA_BACKUP_CLEANUP"));
      }
    }
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
  const failure = new Error(cleanupErrors.length
    ? "Media backup failed and one or more temporary backup objects could not be cleaned up."
    : "Media backup failed; source objects were not modified.");
  failure.code = errorCode(primaryError, "MEDIA_BACKUP");
  failure.cleanupErrors = cleanupErrors;
  throw failure;
}

export async function runMediaOffsiteRestore({
  backupStorage,
  destinationStorage,
  manifest,
  allowOverwrite = false,
  signal = null
} = {}) {
  validateAdapter(backupStorage, ["downloadFile", "verifyObject"], "Backup");
  validateAdapter(destinationStorage, ["headObject", "uploadFile", "verifyObject"], "Restore destination");
  if (typeof allowOverwrite !== "boolean") throw new Error("Media restore overwrite mode must be an explicit boolean.");
  validateManifest(manifest);
  if (backupStorage.bucket === destinationStorage.bucket &&
      backupStorage.endpoint === destinationStorage.endpoint) {
    throw new Error("Restore destination must be independent from the backup source.");
  }
  const tempDir = await mkdtemp(join(tmpdir(), "ev-media-restore-"));
  const restored = [];
  let skippedExisting = 0;
  try {
    const backupReady = await backupStorage.checkReadiness();
    const destinationReady = await destinationStorage.checkReadiness();
    if (backupReady?.ready !== true || backupReady?.storage !== "private" ||
        destinationReady?.ready !== true || destinationReady?.storage !== "private") {
      throw new Error("Backup and restore destination must confirm private storage readiness.");
    }
    if (backupReady.provider !== manifest.destination.provider || backupReady.bucket !== manifest.destination.bucket ||
        destinationReady.provider !== manifest.source.provider || destinationReady.bucket !== manifest.source.bucket) {
      throw new Error("Restore provider and bucket identities do not match the signed-off backup manifest.");
    }
    for (let index = 0; index < manifest.objects.length; index += 1) {
      if (signal?.aborted) throw Object.assign(new Error("Media restore was cancelled."), { code: "MEDIA_RESTORE_ABORTED" });
      const item = manifest.objects[index];
      const localPath = join(tempDir, String(index).padStart(8, "0") + ".blob");
      const downloaded = await backupStorage.downloadFile(item.backupPath, localPath, { signal });
      if (downloaded.size !== item.size || downloaded.sha256 !== item.sha256 ||
          downloaded.contentType !== item.contentType) {
        throw new Error("Offsite backup object failed checksum or metadata verification.");
      }
      const existing = await destinationStorage.headObject(item.sourcePath);
      if (existing?.exists === true) {
        try {
          await destinationStorage.verifyObject(item.sourcePath, {
            expectedSize: item.size, expectedSha256: item.sha256, contentType: item.contentType, signal
          });
          skippedExisting += 1;
          continue;
        } catch (error) {
          if (!allowOverwrite) {
            const conflict = new Error("Restore refused to overwrite an existing staging object that differs from the backup.");
            conflict.code = "MEDIA_RESTORE_TARGET_CONFLICT";
            throw conflict;
          }
        }
      }
      await destinationStorage.uploadFile(item.sourcePath, localPath, item.contentType, { signal });
      const verified = await destinationStorage.verifyObject(item.sourcePath, {
        expectedSize: item.size,
        expectedSha256: item.sha256,
        contentType: item.contentType,
        signal
      });
      if (verified.size !== item.size || verified.sha256 !== item.sha256) {
        throw new Error("Restored media object failed destination verification.");
      }
      restored.push(item.sourcePath);
    }
    return Object.freeze({
      status: "verified",
      backupId: manifest.backupId,
      restoredObjectCount: restored.length,
      skippedExistingObjectCount: skippedExisting,
      totalBytes: manifest.totalBytes,
      destination: { provider: destinationReady.provider, bucket: destinationReady.bucket },
      verification: "source-and-destination-sha256"
    });
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

export async function readMediaBackupManifest({ backupStorage, manifestPath, expectedSha256 } = {}) {
  validateAdapter(backupStorage, ["downloadFile"], "Backup");
  if (typeof manifestPath !== "string" || !SHA256.test(String(expectedSha256 || ""))) {
    throw new Error("Media backup manifest locator and SHA-256 are required.");
  }
  validateObjectPath(manifestPath);
  const tempDir = await mkdtemp(join(tmpdir(), "ev-media-manifest-"));
  const localPath = join(tempDir, "manifest.json");
  try {
    const receipt = await backupStorage.downloadFile(manifestPath, localPath);
    const bytes = await readFile(localPath);
    const digest = createHash("sha256").update(bytes).digest("hex");
    if (receipt.sha256 !== digest || digest !== expectedSha256.toLowerCase()) {
      throw new Error("Media backup manifest SHA-256 verification failed.");
    }
    const manifest = validateManifest(JSON.parse(bytes.toString("utf8")));
    if (manifestPath !== manifest.backupId + "/" + manifest.backupId + "/manifest.json") {
      throw new Error("Media backup manifest path does not match its immutable backup ID.");
    }
    return manifest;
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}
